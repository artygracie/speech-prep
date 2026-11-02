import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.create }));
import { GET } from "./route";
const id = "10000000-0000-0000-0000-000000000001";
const request = () => new Request(`https://speechprep.test/api/sessions/status?session_id=${id}`);
function client(owner = "owner", job: unknown = null, report: unknown = null) {
  return { auth: { getUser: async () => ({ data: { user: { id: "owner" } } }) }, from: (table: string) => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: table === "sessions" ? { user_id: owner, updated_at: "now" } : table === "ai_reports" ? report : job, error: null }) }) }) }) };
}
beforeEach(() => vi.resetAllMocks());
it("hides foreign sessions", async () => {
  mocks.create.mockResolvedValue(client("other"));
  expect((await GET(request())).status).toBe(404);
});
it("omits malformed partial analysis and private lease fields", async () => {
  mocks.create.mockResolvedValue(client("owner", { status: "running", stage: "coaching", analysis: { invalid: true }, lease_token: "private", last_error_code: null, updated_at: "now" }));
  const res = await GET(request());
  expect(res.headers.get("cache-control")).toBe("private, no-store");
  const body = await res.json();
  expect(body.stage).toBe("coaching");
  expect(body.review).toBeNull();
  expect(JSON.stringify(body)).not.toContain("private");
});
it("keeps historical report completion accessible", async () => {
  mocks.create.mockResolvedValue(client("owner", null, { id: "legacy", rehearsal: null }));
  expect((await (await GET(request())).json()).stage).toBe("complete");
});
