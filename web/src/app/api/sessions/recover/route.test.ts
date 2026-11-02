import { afterEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ drain: vi.fn() }));
vi.mock("@/lib/session-processing", () => ({ drainRehearsals: mocks.drain }));
import { GET } from "./route";
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });
it("fails closed without configured worker authority", async () => {
  vi.stubEnv("CRON_SECRET", "");
  expect((await GET(new Request("https://speechprep.test"))).status).toBe(401);
  expect(mocks.drain).not.toHaveBeenCalled();
});
it("rejects wrong secret even with a browser cookie", async () => {
  vi.stubEnv("CRON_SECRET", "expected");
  expect((await GET(new Request("https://speechprep.test", { headers: { authorization: "Bearer wrong", cookie: "session=owner" } }))).status).toBe(401);
  expect(mocks.drain).not.toHaveBeenCalled();
});
it("waits for recovery to complete", async () => {
  vi.stubEnv("CRON_SECRET", "expected");
  mocks.drain.mockResolvedValue(undefined);
  expect((await GET(new Request("https://speechprep.test", { headers: { authorization: "Bearer expected" } }))).status).toBe(200);
  expect(mocks.drain).toHaveBeenCalledOnce();
});
