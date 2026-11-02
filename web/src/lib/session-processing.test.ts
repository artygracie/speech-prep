import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ claim: vi.fn(), admin: vi.fn(), transcribe: vi.fn(), coach: vi.fn(), capture: vi.fn(), fetch: vi.fn() }));
vi.mock("@/lib/processing-jobs", () => ({ claimRehearsal: mocks.claim, asJson: (value: unknown) => JSON.parse(JSON.stringify(value)), MAX_RECORDING_BYTES: 100 * 1024 * 1024 }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mocks.admin }));
vi.mock("@/lib/deepgram", () => ({ transcribeBuffer: mocks.transcribe, DeepgramUnavailableError: class extends Error {} }));
vi.mock("@/lib/rehearsal/coach", () => ({ generateCompactFeedback: mocks.coach }));
vi.mock("@sentry/nextjs", () => ({ captureException: mocks.capture }));
import { processRehearsal } from "./session-processing";
import { analyzeRehearsal } from "./rehearsal/analyze";
import { fallbackFeedback } from "./rehearsal/feedback";
const sections = [{ id: "section", name: "Open", body: "This is a useful short speech for testing recorded words", targetSeconds: 10, position: 0 }];
const words = sections[0].body.split(" ").map((word, i) => ({ word, startMs: i * 800, endMs: i * 800 + 500, confidence: 0.95 }));
const analysis = analyzeRehearsal({ sections, words, mode: "with-script", durationMs: 10000 });
const job = { session_id: "sid", user_id: "owner", stage: "transcription", lease_token: "lease", attempt_count: 1, available_at: new Date().toISOString(), created_at: new Date().toISOString(), analysis: null };
let rpc: ReturnType<typeof vi.fn>;
function mockAdmin() {
  rpc = vi.fn().mockResolvedValue({ data: true, error: null });
  return {
    rpc,
    from: (table: string) => ({ select: () => ({ eq: () => table === "sessions"
      ? { single: async () => ({ data: { id: "sid", user_id: "owner", script_version_id: "version", audio_path: "owner/sid.webm", audio_mime: "audio/webm", audio_bytes: 10, duration_ms: 10000, mode: "with-script", practice_context: null, audio_analysis: null }, error: null }) }
      : { order: async () => ({ data: sections.map((s) => ({ ...s, target_seconds: s.targetSeconds })), error: null }) } }) }),
    storage: { from: () => ({ createSignedUrl: async () => ({ data: { signedUrl: "https://recordings.test/audio" }, error: null }) }) },
  };
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.claim.mockResolvedValue(job);
  mocks.admin.mockReturnValue(mockAdmin());
  mocks.fetch.mockResolvedValue(new Response(new Uint8Array(10), { headers: { "content-length": "10" } }));
  vi.stubGlobal("fetch", mocks.fetch);
  mocks.transcribe.mockResolvedValue({ text: words.map((w) => w.word).join(" "), words });
  mocks.coach.mockResolvedValue({ feedback: fallbackFeedback(analysis), model: "measurements-v1", inputTokens: 0, outputTokens: 0 });
});
describe("durable processing checkpoints", () => {
  it("does no vendor work without a claim", async () => {
    mocks.claim.mockResolvedValue(null);
    expect(await processRehearsal("sid")).toBe(false);
    expect(mocks.transcribe).not.toHaveBeenCalled();
  });
  it("writes measurements before coaching and atomically delivers", async () => {
    expect(await processRehearsal("sid")).toBe(true);
    expect(rpc.mock.calls.map(([name]) => name)).toEqual(["checkpoint_rehearsal", "complete_rehearsal"]);
    expect(rpc.mock.calls[0][1].p_lease_token).toBe("lease");
    expect(rpc.mock.invocationCallOrder[0]).toBeLessThan(mocks.coach.mock.invocationCallOrder[0]);
  });
  it("resumes coaching from the saved checkpoint without re-transcribing", async () => {
    mocks.claim.mockResolvedValue({ ...job, stage: "coaching", analysis });
    await processRehearsal("sid");
    expect(mocks.transcribe).not.toHaveBeenCalled();
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(rpc.mock.calls.map(([name]) => name)).toEqual(["complete_rehearsal"]);
  });
  it("stops after a fenced-out checkpoint", async () => {
    rpc.mockResolvedValueOnce({ data: false, error: null });
    await processRehearsal("sid");
    expect(mocks.coach).not.toHaveBeenCalled();
  });
  it("preserves the checkpoint if report delivery fails", async () => {
    rpc.mockResolvedValueOnce({ data: true, error: null }).mockResolvedValueOnce({ data: null, error: { code: "timeout" } });
    await processRehearsal("sid");
    expect(rpc).toHaveBeenLastCalledWith("fail_rehearsal", expect.objectContaining({ p_error_code: "report_delivery_unavailable", p_retryable: true, p_lease_token: "lease" }));
  });
  it("marks no speech terminal instead of retrying a silent take", async () => {
    mocks.transcribe.mockResolvedValue({ text: "", words: [] });
    await processRehearsal("sid");
    expect(mocks.coach).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledWith("fail_rehearsal", expect.objectContaining({ p_error_code: "no_speech", p_retryable: false }));
  });
  it("does not retry an oversized alignment", async () => {
    mocks.transcribe.mockRejectedValue(new RangeError("This script and transcript are too large to compare safely. Practice a shorter section."));
    await processRehearsal("sid");
    expect(mocks.coach).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledWith("fail_rehearsal", expect.objectContaining({ p_error_code: "alignment_too_large", p_retryable: false }));
  });
  it("retries provider failure without leaking raw error content", async () => {
    mocks.transcribe.mockRejectedValue(new Error("private vendor details"));
    await processRehearsal("sid");
    expect(rpc).toHaveBeenCalledWith("fail_rehearsal", expect.objectContaining({ p_error_code: "transcription_unavailable", p_retryable: true }));
    expect(mocks.capture.mock.calls[0][0].message).toBe("transcription_unavailable");
  });
});
