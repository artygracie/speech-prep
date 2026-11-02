import { AUDIO_SAMPLE_RATE, MAX_ANALYSIS_DURATION_MS, normalizeCaptureSettings, unavailableAudio, type AudioCaptureSettings, type AudioDelivery } from "./audio-delivery";
export { normalizeCaptureSettings } from "./audio-delivery";

const MAX_AUDIO_BYTES = 40 * 1024 * 1024;

/** Optional parallel enrichment. A timeout or unsupported browser never rejects a take. */
export async function analyzeRecording(
  blob: Blob,
  capture: Partial<AudioCaptureSettings> = {},
  options: { signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<AudioDelivery> {
  const settings = normalizeCaptureSettings(capture);
  if (options.signal?.aborted) return unavailableAudio("cancelled", settings);
  if (typeof OfflineAudioContext === "undefined" || typeof Worker === "undefined") return unavailableAudio("unsupported", settings);
  if (!blob.size || blob.size > MAX_AUDIO_BYTES) return unavailableAudio("too-long", settings);
  let worker: Worker | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let settled = false;
  let abort: (() => void) | undefined;
  try {
    return await new Promise<AudioDelivery>((resolve) => {
      const finish = (result: AudioDelivery) => {
        if (settled) return;
        settled = true;
        worker?.terminate();
        clearTimeout(timer);
        if (abort) options.signal?.removeEventListener("abort", abort);
        resolve(result);
      };
      abort = () => finish(unavailableAudio("cancelled", settings));
      options.signal?.addEventListener("abort", abort, { once: true });
      timer = setTimeout(() => finish(unavailableAudio("timeout", settings)), Math.max(100, Math.min(options.timeoutMs ?? 8000, 15_000)));
      void (async () => {
        try {
          // The decoder supplies filtered resampling. Analysis never uses naive decimation.
          const context = new OfflineAudioContext(1, 1, AUDIO_SAMPLE_RATE);
          const decoded = await context.decodeAudioData(await blob.arrayBuffer());
          if (settled) return;
          const durationMs = Math.round(decoded.duration * 1000);
          if (durationMs > MAX_ANALYSIS_DURATION_MS) return finish(unavailableAudio("too-long", settings, durationMs));
          // Browser microphone recordings are normally mono. Average stereo recordings.
          const samples = new Float32Array(decoded.length);
          for (let channel = 0; channel < decoded.numberOfChannels; channel++) {
            const data = decoded.getChannelData(channel);
            for (let i = 0; i < samples.length; i++) samples[i] += data[i] / decoded.numberOfChannels;
          }
          worker = new Worker(new URL("./audio-delivery.worker.ts", import.meta.url));
          worker.onmessage = (event: MessageEvent<AudioDelivery>) => finish(event.data);
          worker.onerror = () => finish(unavailableAudio("decode-failed", settings, durationMs));
          worker.postMessage({ samples, capture: settings }, [samples.buffer]);
        } catch {
          finish(unavailableAudio("decode-failed", settings));
        }
      })();
    });
  } finally {
    worker?.terminate();
    clearTimeout(timer);
    if (abort) options.signal?.removeEventListener("abort", abort);
  }
}
