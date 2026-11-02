import { beforeEach, describe, expect, it, vi } from "vitest";
import { exampleReview } from "@/lib/rehearsal/demo-example";
import { readReviewStream, type ReviewEvent } from "@/lib/rehearsal/stream";
const mocks = vi.hoisted(() => ({ reserve: vi.fn(), transcribe: vi.fn(), coach: vi.fn(), track: vi.fn(), after: vi.fn() }));
vi.mock("@/lib/demo-limits", () => ({ reserveDemoUsage: mocks.reserve }));
vi.mock("@/lib/deepgram", () => ({ transcribeBuffer: mocks.transcribe }));
vi.mock("@/lib/rehearsal/coach", () => ({ generateCompactFeedback: mocks.coach }));
vi.mock("@/lib/track", () => ({ track: mocks.track }));
vi.mock("next/server", () => ({ after: mocks.after }));
import { POST } from "./route";

const request = (mime = "audio/webm", extra?: Record<string, string>) => {
  const data = new FormData(); data.set("audio", new Blob([new Uint8Array(5000)], { type: mime }), "take");
  Object.entries(extra ?? {}).forEach(([key, value]) => data.set(key, value));
  return new Request("http://localhost/api/demo/report", { method: "POST", body: data });
};
beforeEach(() => { vi.clearAllMocks(); mocks.reserve.mockResolvedValue("allowed"); mocks.transcribe.mockResolvedValue({ words: exampleReview.analysis.words }); mocks.coach.mockResolvedValue({ feedback: exampleReview.feedback, inputTokens: 20, outputTokens: 30, model: "test" }); });

describe("ephemeral demo pipeline", () => {
  it("sends metrics while the coaching promise is still pending", async () => {
    let finish!: (value: unknown) => void;
    mocks.coach.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    const response = await POST(request());
    expect(response.headers.get("content-type")).toContain("ndjson");
    const reader = response.body!.getReader();
    const first = await reader.read();
    expect(JSON.parse(new TextDecoder().decode(first.value)).type).toBe("metrics");
    finish({ feedback: exampleReview.feedback, inputTokens: 20, outputTokens: 30, model: "test" });
    expect(JSON.parse(new TextDecoder().decode((await reader.read()).value)).type).toBe("complete");
    expect((await reader.read()).done).toBe(true);
  });
  it("rejects unsupported formats before spending allowance or invoking vendors", async () => {
    expect((await POST(request("text/plain"))).status).toBe(415);
    expect(mocks.reserve).not.toHaveBeenCalled(); expect(mocks.transcribe).not.toHaveBeenCalled();
  });
  it("fails closed when quota storage is unavailable", async () => {
    mocks.reserve.mockResolvedValue("unavailable"); expect((await POST(request())).status).toBe(503);
    expect(mocks.transcribe).not.toHaveBeenCalled();
  });
  it("returns 429 when the allowance is exhausted", async () => {
    mocks.reserve.mockResolvedValue("limited"); expect((await POST(request())).status).toBe(429);
  });
  it("rejects malformed multipart and missing audio", async () => {
    expect((await POST(new Request("http://localhost", { method: "POST", body: "invalid" }))).status).toBe(400);
    expect((await POST(new Request("http://localhost", { method: "POST", body: new FormData() }))).status).toBe(400);
  });
  it("does not fabricate coaching from silence", async () => {
    mocks.transcribe.mockResolvedValue({ words: [] });
    const seen: ReviewEvent[] = [];
    await readReviewStream((await POST(request())).body!, (event) => seen.push(event));
    expect(seen[0].type).toBe("error"); expect(mocks.coach).not.toHaveBeenCalled();
  });
  it("preserves initial results if the coach throws", async () => {
    mocks.coach.mockRejectedValue(new Error("timeout"));
    const seen: ReviewEvent[] = [];
    await readReviewStream((await POST(request())).body!, (event) => seen.push(event));
    expect(seen.map((event) => event.type)).toEqual(["metrics", "error"]);
  });
  it("ignores malformed optional acoustic payloads", async () => {
    const seen: ReviewEvent[] = [];
    await readReviewStream((await POST(request("audio/webm", { audio_analysis: '{"voice":"confident"}' }))).body!, (event) => seen.push(event));
    expect(seen.map((event) => event.type)).toEqual(["metrics", "complete"]);
    expect(seen[0].type === "metrics" && seen[0].review.analysis.audioStatus).toBe("unavailable");
  });
});

it("bounds actual multipart bytes without trusting Content-Length", async () => {
  const { MAX_AUDIO_BYTES } = await import("@/lib/demo-config");
  const req = new Request("http://localhost", { method: "POST", body: new Uint8Array(MAX_AUDIO_BYTES + 200_001), headers: { "content-type": "multipart/form-data; boundary=x", "content-length": "1" } });
  expect((await POST(req)).status).toBe(413);
  expect(mocks.reserve).not.toHaveBeenCalled();
  expect(mocks.transcribe).not.toHaveBeenCalled();
});
it("does not invoke providers for an already aborted request", async () => {
  const controller = new AbortController(); controller.abort();
  const req = new Request(request(), { signal: controller.signal });
  expect((await POST(req)).status).toBe(499);
  expect(mocks.reserve).not.toHaveBeenCalled();
});
it("stops before coaching when a response is cancelled during transcription", async () => {
  let finish!: (value: unknown) => void;
  mocks.transcribe.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const response = await POST(request());
  await response.body!.cancel();
  finish({ words: exampleReview.analysis.words });
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(mocks.coach).not.toHaveBeenCalled();
  expect(mocks.track).not.toHaveBeenCalled();
});
