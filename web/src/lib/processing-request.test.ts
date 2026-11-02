import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ createClient: vi.fn(), enqueue: vi.fn(), process: vi.fn(), after: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));
vi.mock("@/lib/processing-jobs", () => ({ UUID_PATTERN: /^[0-9a-f-]{36}$/i, enqueueRehearsal: mocks.enqueue }));
vi.mock("@/lib/session-processing", () => ({ processRehearsal: mocks.process }));
vi.mock("next/server", () => ({ after: mocks.after }));
import { requestSessionProcessing } from "./processing-request";

const id = "10000000-0000-0000-0000-000000000001";
function client(user: { id: string } | null, session: unknown, error: unknown = null) {
  return { auth: { getUser: vi.fn().mockResolvedValue({ data: { user } }) }, from: () => ({ select: () => ({ eq: () => ({ maybeSingle: vi.fn().mockResolvedValue({ data: session, error }) }) }) }) };
}
const request = (value: unknown) => new Request("https://speechprep.test/api/sessions/process", { method: "POST", body: JSON.stringify(value) });

beforeEach(() => { vi.resetAllMocks(); mocks.enqueue.mockResolvedValue(undefined); });
describe("processing request authorization and enqueue", () => {
  it.each([null, {}, { session_id: "bad" }, { session_id: id, retry: "yes" }])("rejects malformed body %j", async (body) => {
    expect((await requestSessionProcessing(request(body))).status).toBe(400);
    expect(mocks.createClient).not.toHaveBeenCalled();
  });
  it("rejects invalid JSON", async () => {
    expect((await requestSessionProcessing(new Request("https://speechprep.test", { method: "POST", body: "{" }))).status).toBe(400);
  });
  it("requires authentication", async () => {
    mocks.createClient.mockResolvedValue(client(null, null));
    expect((await requestSessionProcessing(request({ session_id: id }))).status).toBe(401);
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });
  it("does not enqueue another user's recording", async () => {
    mocks.createClient.mockResolvedValue(client({ id: "owner" }, { user_id: "other", audio_path: "other/path" }));
    expect((await requestSessionProcessing(request({ session_id: id }))).status).toBe(404);
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });
  it("waits for actual uploaded audio", async () => {
    mocks.createClient.mockResolvedValue(client({ id: "owner" }, { user_id: "owner", audio_path: null }));
    expect((await requestSessionProcessing(request({ session_id: id }))).status).toBe(409);
  });
  it("enqueues durably before scheduling the prompt attempt", async () => {
    mocks.createClient.mockResolvedValue(client({ id: "owner" }, { user_id: "owner", audio_path: "owner/path" }));
    const response = await requestSessionProcessing(request({ session_id: id, retry: true }));
    expect(response.status).toBe(202);
    expect(mocks.enqueue).toHaveBeenCalledWith(id, "owner", true);
    expect(mocks.after).toHaveBeenCalledOnce();
    expect(mocks.process).not.toHaveBeenCalled();
    await mocks.after.mock.calls[0][0]();
    expect(mocks.process).toHaveBeenCalledWith(id);
  });
  it("does not pretend enqueue succeeded on a DB failure", async () => {
    mocks.createClient.mockResolvedValue(client({ id: "owner" }, { user_id: "owner", audio_path: "owner/path" }));
    mocks.enqueue.mockRejectedValue(new Error("unavailable"));
    expect((await requestSessionProcessing(request({ session_id: id }))).status).toBe(503);
    expect(mocks.after).not.toHaveBeenCalled();
  });
});
