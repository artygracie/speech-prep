import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PracticeContext } from "@/lib/rehearsal/types";
const mocks = vi.hoisted(() => ({ client: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.client }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/session-processing", () => ({ processRehearsal: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn(() => { throw new Error("redirect"); }) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/server", () => ({ after: vi.fn() }));
import { createSession } from "./sessions-actions";
const version = "version-current";
const context: PracticeContext = { version: 1, sectionIds: ["story"], goal: "fillers", sourceSessionId: "source" };
let source: { user_id: string; speech_id: string; script_version_id: string; mode: string };
let inserts: Record<string, unknown>[];
beforeEach(() => {
  inserts = [];
  source = { user_id: "owner", speech_id: "speech", script_version_id: version, mode: "freestyle" };
  mocks.client.mockResolvedValue({
    auth: { getUser: async () => ({ data: { user: { id: "owner" } } }) },
    from(table: string) {
      const filters: Record<string, unknown> = {};
      let inserted = false;
      const result = () => {
        let data: unknown = null;
        if (table === "profiles") data = { id: "owner" };
        if (table === "entitlements") data = { plan: "free", is_entitled: true };
        if (table === "speeches") data = { id: "speech", current_version: 2 };
        if (table === "script_versions") data = { id: version };
        if (table === "sections") data = [{ id: "opening" }, { id: "story" }];
        if (table === "sessions") data = inserted ? { id: "new-session" } : filters.user_id === source.user_id ? source : null;
        return { data, error: null };
      };
      const query = {
        select: () => query,
        eq: (key: string, value: unknown) => { filters[key] = value; return query; },
        insert: (value: Record<string, unknown>) => { if (table === "sessions") inserts.push(value); inserted = true; return query; },
        maybeSingle: async () => result(), single: async () => result(),
        then: (resolve: (value: ReturnType<typeof result>) => unknown) => Promise.resolve(result()).then(resolve),
      };
      return query;
    },
  });
});
describe("createSession practice boundary", () => {
  it("persists validated scope and preserves memory mode", async () => {
    expect(await createSession("speech", "freestyle", { context, scriptVersionId: version })).toMatchObject({ ok: true, sessionId: "new-session" });
    expect(inserts).toEqual([expect.objectContaining({ mode: "freestyle", user_id: "owner", script_version_id: version, practice_context: context })]);
  });
  it("allows legacy full-speech callers", async () => {
    expect(await createSession("speech", "with-script")).toMatchObject({ ok: true });
    expect(inserts[0].practice_context).toBeNull();
  });
  it("rejects a stale recorder before inserting", async () => {
    expect(await createSession("speech", "freestyle", { context, scriptVersionId: "old-version" })).toMatchObject({ ok: false, reason: "invalid_practice" });
    expect(inserts).toHaveLength(0);
  });
  it("rejects sections outside the current script", async () => {
    expect(await createSession("speech", "freestyle", { context: { ...context, sectionIds: ["foreign-section"] }, scriptVersionId: version })).toMatchObject({ ok: false, reason: "invalid_practice" });
    expect(inserts).toHaveLength(0);
  });
  it.each(["user_id", "speech_id", "script_version_id"] as const)("rejects source with another %s", async (field) => {
    source[field] = "foreign";
    expect(await createSession("speech", "freestyle", { context, scriptVersionId: version })).toMatchObject({ ok: false, reason: "invalid_practice" });
    expect(inserts).toHaveLength(0);
  });
});
