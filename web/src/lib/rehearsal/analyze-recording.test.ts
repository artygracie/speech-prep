import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { analyzeRecording } from "./analyze-recording";
import { analyzeAudioSamples, AUDIO_SAMPLE_RATE } from "./audio-delivery";

const decode = vi.fn();
const workers: FakeWorker[] = [];
class FakeWorker {
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: (() => void) | null = null;
  terminate = vi.fn();
  postMessage = vi.fn();
  constructor() { workers.push(this); }
}
class FakeOfflineContext { decodeAudioData = decode; }
const buffer = () => ({ duration: 4, length: AUDIO_SAMPLE_RATE * 4, numberOfChannels: 1, getChannelData: () => new Float32Array(AUDIO_SAMPLE_RATE * 4) });
const blob = new Blob(["recorded-audio"], { type: "audio/webm" });

beforeEach(() => {
  workers.length = 0;
  decode.mockReset().mockResolvedValue(buffer());
  vi.stubGlobal("OfflineAudioContext", FakeOfflineContext);
  vi.stubGlobal("Worker", FakeWorker);
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("optional recorded Blob enrichment", () => {
  it("decodes the complete Blob and transfers resampled PCM to a worker", async () => {
    const pending = analyzeRecording(blob, { autoGainControl: false });
    await vi.waitFor(() => expect(workers).toHaveLength(1));
    const worker = workers[0];
    const [{ samples, capture }, transfer] = worker.postMessage.mock.calls[0];
    expect(samples).toBeInstanceOf(Float32Array);
    expect(transfer[0]).toBe(samples.buffer);
    expect(capture.autoGainControl).toBe(false);
    const result = analyzeAudioSamples(samples, AUDIO_SAMPLE_RATE, capture);
    worker.onmessage!({ data: result } as MessageEvent);
    expect(await pending).toEqual(result);
    expect(worker.terminate).toHaveBeenCalled();
  });
  it("returns an honest unavailable status when the browser cannot decode", async () => {
    decode.mockRejectedValue(new Error("unsupported codec"));
    expect((await analyzeRecording(blob)).reason).toBe("decode-failed");
    expect(workers).toHaveLength(0);
    vi.stubGlobal("Worker", undefined);
    expect((await analyzeRecording(blob)).reason).toBe("unsupported");
  });
  it("does no work on a cancelled request and terminates an active worker", async () => {
    const controller = new AbortController();
    controller.abort();
    expect((await analyzeRecording(blob, {}, { signal: controller.signal })).reason).toBe("cancelled");
    expect(decode).not.toHaveBeenCalled();
    const active = new AbortController();
    const pending = analyzeRecording(blob, {}, { signal: active.signal });
    await vi.waitFor(() => expect(workers).toHaveLength(1));
    active.abort();
    expect((await pending).reason).toBe("cancelled");
    expect(workers[0].terminate).toHaveBeenCalled();
  });
  it("bounds decode time and does not start work after a late decode completes", async () => {
    vi.useFakeTimers();
    let finishDecode!: (value: ReturnType<typeof buffer>) => void;
    decode.mockReturnValue(new Promise((resolve) => { finishDecode = resolve; }));
    const pending = analyzeRecording(blob, {}, { timeoutMs: 100 });
    await vi.advanceTimersByTimeAsync(101);
    expect((await pending).reason).toBe("timeout");
    finishDecode(buffer());
    await Promise.resolve();
    expect(workers).toHaveLength(0);
  });
  it("does not copy or analyze recordings beyond the analysis duration budget", async () => {
    const getChannelData = vi.fn();
    decode.mockResolvedValue({ ...buffer(), duration: 601, getChannelData });
    expect((await analyzeRecording(blob)).reason).toBe("too-long");
    expect(getChannelData).not.toHaveBeenCalled();
    expect(workers).toHaveLength(0);
  });
  it("contains a worker failure without rejecting the rehearsal", async () => {
    const pending = analyzeRecording(blob);
    await vi.waitFor(() => expect(workers).toHaveLength(1));
    workers[0].onerror!();
    expect((await pending).reason).toBe("decode-failed");
    expect(workers[0].terminate).toHaveBeenCalled();
  });
});
