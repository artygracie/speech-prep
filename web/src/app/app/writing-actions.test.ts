import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ client: vi.fn(), admin: vi.fn(), generate: vi.fn(), update: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.client }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mocks.admin }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@anthropic-ai/sdk", () => ({ default: class { messages = { create: mocks.generate }; } }));
import { requestWritingSuggestions } from "./writing-actions";
const id = "11111111-1111-4111-8111-111111111111";
let owner: string;
let authenticated: boolean;
let savedEdits: unknown[];
let latestVersion: string;
beforeEach(() => {
  vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
  owner = "owner"; authenticated = true; savedEdits = []; latestVersion = "v1";
  mocks.generate.mockResolvedValue({ content: [{ type: "text", text: JSON.stringify([{ section_id: "story", before: "I wanted to thank you", after: "Thank you", reason: "Get to the thanks directly." }]) }] });
  mocks.client.mockResolvedValue({
    auth: { getUser: async () => ({ data: { user: authenticated ? { id: "owner" } : null } }) },
    from(table: string) {
      const data = () => table === "sessions" ? { id, user_id: owner, speech_id: "speech", script_version_id: "v1", status: "transcribed", practice_context: { version: 1, sectionIds: ["story"], sourceSessionId: null, goal: "delivery" } }
        : table === "sections" ? [{ id: "opening", body: "Private unpracticed opening" }, { id: "story", body: "I wanted to thank you for being here." }]
        : table === "speeches" ? { current_version: 1 } : table === "script_versions" ? { id: latestVersion } : { suggested_edits: savedEdits };
      const query = { select: () => query, eq: () => query, order: () => query, maybeSingle: async () => ({ data: data() }), then: (resolve: (r: unknown) => unknown) => Promise.resolve({ data: data() }).then(resolve) };
      return query;
    },
  });
  mocks.admin.mockReturnValue({ from: () => ({ update: mocks.update }) });
  mocks.update.mockImplementation((payload: { suggested_edits: unknown[] }) => ({ eq: () => ({
    or: async (condition: string) => {
      expect(condition).toBe("suggested_edits.is.null,suggested_edits.eq.[]");
      if (!savedEdits.length) savedEdits = payload.suggested_edits;
      return { error: null };
    },
  }) }));
});
describe("on-demand writing action", () => {
  it.each(["anonymous", "foreign"])("rejects %s access before provider or privileged writes", async (kind) => {
    if (kind === "anonymous") authenticated = false; else owner = "other";
    await expect(requestWritingSuggestions(id)).rejects.toThrow();
    expect(mocks.generate).not.toHaveBeenCalled(); expect(mocks.update).not.toHaveBeenCalled();
  });
  it("rejects a changed script before generation", async () => {
    latestVersion = "v2";
    await expect(requestWritingSuggestions(id)).rejects.toThrow("script has changed");
    expect(mocks.generate).not.toHaveBeenCalled(); expect(mocks.update).not.toHaveBeenCalled();
  });
  it("sends only scoped script and saves validated suggestions without changing the script", async () => {
    expect(await requestWritingSuggestions(id)).toEqual({ count: 1 });
    const request = mocks.generate.mock.calls[0][0];
    expect(request.messages[0].content).toContain("story");
    expect(request.messages[0].content).not.toContain("Private unpracticed");
    expect(mocks.update).toHaveBeenCalledWith({ suggested_edits: [expect.objectContaining({ section_id: "story", kind: "rephrase" })] });
  });
  it("reuses saved suggestions without spending another provider call", async () => {
    savedEdits = [{ id: "existing" }];
    expect(await requestWritingSuggestions(id)).toEqual({ count: 1 });
    expect(mocks.generate).not.toHaveBeenCalled();
  });
  it("keeps the first writer's suggestions when concurrent generation finishes later", async () => {
    let finishSlow!: (value: unknown) => void;
    let slowStarted!: () => void;
    const started = new Promise<void>((resolve) => { slowStarted = resolve; });
    mocks.generate.mockImplementationOnce(() => {
      slowStarted();
      return new Promise((resolve) => { finishSlow = resolve; });
    });
    const slowRequest = requestWritingSuggestions(id);
    await started;
    await requestWritingSuggestions(id);
    const firstSaved = structuredClone(savedEdits);
    finishSlow({ content: [{ type: "text", text: JSON.stringify([
      { section_id: "story", before: "I wanted to thank you", after: "Many thanks", reason: "A different rewrite." },
      { section_id: "story", before: "for being here.", after: "for joining us.", reason: "A second suggestion." },
    ]) }] });
    expect(await slowRequest).toEqual({ count: 1 });
    expect(savedEdits).toEqual(firstSaved);
    expect(mocks.update).toHaveBeenCalledTimes(2);
  });
  it("does not persist invented anchors or provider failures", async () => {
    mocks.generate.mockResolvedValue({ content: [{ type: "text", text: '[{"section_id":"story","before":"invented","after":"new","reason":"reason"}]' }] });
    await expect(requestWritingSuggestions(id)).rejects.toThrow("verify");
    expect(mocks.update).not.toHaveBeenCalled();
    mocks.generate.mockRejectedValue(new Error("provider secrets"));
    await expect(requestWritingSuggestions(id)).rejects.toThrow("could not finish");
    expect(mocks.update).not.toHaveBeenCalled();
  });
});
