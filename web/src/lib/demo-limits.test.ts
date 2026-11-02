import { beforeEach, afterEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ rpc: mocks.rpc }) }));
import { reserveDemoUsage } from "./demo-limits";
const req = new Request("https://speechprep.test", { headers: { "x-forwarded-for": "203.0.113.7" } });
beforeEach(() => { vi.resetAllMocks(); vi.stubEnv("DEMO_RATE_LIMIT_SECRET", "test-secret"); vi.stubEnv("COACH_TRIGGER_SECRET", ""); });
afterEach(() => vi.unstubAllEnvs());
it("hashes the IP before atomic reservation and isolates token quota", async () => {
  mocks.rpc.mockResolvedValue({ data: true, error: null });
  expect(await reserveDemoUsage(req, "token")).toBe("allowed");
  expect(mocks.rpc).toHaveBeenCalledWith("reserve_demo_usage", { p_ip_hash: expect.stringMatching(/^[a-f0-9]{64}$/), p_kind: "token" });
});
it("honors a denied reservation", async () => {
  mocks.rpc.mockResolvedValue({ data: false, error: null });
  expect(await reserveDemoUsage(req)).toBe("limited");
});
it("fails closed on DB error", async () => {
  mocks.rpc.mockResolvedValue({ data: null, error: { code: "error" } });
  expect(await reserveDemoUsage(req)).toBe("unavailable");
});
it("fails closed when admin client throws", async () => {
  mocks.rpc.mockRejectedValue(new Error("missing credentials"));
  expect(await reserveDemoUsage(req)).toBe("unavailable");
});
it("fails closed without a hashing secret", async () => {
  vi.stubEnv("DEMO_RATE_LIMIT_SECRET", "");
  expect(await reserveDemoUsage(req)).toBe("unavailable");
  expect(mocks.rpc).not.toHaveBeenCalled();
});
