/** Recorded-signal measurements, not an assessment of emotion or speaking ability. */
export const AUDIO_ANALYSIS_VERSION = 1;
export const AUDIO_SAMPLE_RATE = 8000;
export const MAX_ANALYSIS_DURATION_MS = 600_000;
export const AUDIO_WINDOW_MS = 4000;
const FRAME_MS = 50;
const HOP_MS = 100;
const MIN_PITCH_HZ = 65;
const MAX_PITCH_HZ = 500;
const MIN_RMS_DB = -50;
const MAX_CLIPPED_FRACTION = 0.01;

export type AudioCaptureSettings = {
  autoGainControl: boolean | null;
  noiseSuppression: boolean | null;
  echoCancellation: boolean | null;
};
export type AudioUnavailableReason = "decode-failed" | "unsupported" | "timeout" | "cancelled" | "too-long" | "invalid-samples" | "too-short" | "insufficient-voice" | "clipping";
export type AudioWindow = {
  startMs: number;
  endMs: number;
  voicedMs: number;
  voicedFraction: number;
  periodicity: number;
  pitchLowHz: number;
  pitchHighHz: number;
  pitchSpreadSemitones: number;
  rmsDb: number;
  /** Last-half minus first-half voiced RMS; unavailable under AGC. */
  energyDeltaDb: number | null;
};
export type AudioDelivery = {
  version: 1;
  source: "recorded-audio";
  status: "available" | "insufficient" | "unavailable";
  reason: AudioUnavailableReason | null;
  durationMs: number;
  sampleRate: number;
  capture: AudioCaptureSettings;
  clippedFraction: number;
  voicedFraction: number;
  windows: AudioWindow[];
};

export function normalizeCaptureSettings(settings: Partial<AudioCaptureSettings> = {}): AudioCaptureSettings {
  const setting = (v: unknown) => typeof v === "boolean" ? v : null;
  return { autoGainControl: setting(settings.autoGainControl), noiseSuppression: setting(settings.noiseSuppression), echoCancellation: setting(settings.echoCancellation) };
}

export function unavailableAudio(reason: AudioUnavailableReason, capture: Partial<AudioCaptureSettings> = {}, durationMs = 0): AudioDelivery {
  return { version: 1, source: "recorded-audio", status: "unavailable", reason, durationMs, sampleRate: AUDIO_SAMPLE_RATE, capture: normalizeCaptureSettings(capture), clippedFraction: 0, voicedFraction: 0, windows: [] };
}

function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) * p)] ?? 0;
}

/** YIN cumulative-mean normalized difference, with no forced pitch for noise. */
export function estimatePitch(frame: Float32Array, sampleRate: number): { hz: number; periodicity: number } | null {
  if (!Number.isFinite(sampleRate) || sampleRate < 2000 || sampleRate > 192000 || frame.length > sampleRate) return null;
  const maxLag = Math.floor(sampleRate / MIN_PITCH_HZ);
  const minLag = Math.ceil(sampleRate / MAX_PITCH_HZ);
  const length = frame.length - maxLag;
  if (length < maxLag || !Number.isFinite(sampleRate)) return null;
  const difference = new Float64Array(maxLag + 1);
  let running = 0;
  for (let lag = 1; lag <= maxLag; lag++) {
    let sum = 0;
    for (let i = 0; i < length; i++) {
      const delta = frame[i] - frame[i + lag];
      sum += delta * delta;
    }
    running += sum;
    difference[lag] = running > 0 ? sum * lag / running : 1;
  }
  for (let lag = minLag; lag < maxLag; lag++) {
    if (difference[lag] >= 0.12) continue;
    while (lag + 1 <= maxLag && difference[lag + 1] < difference[lag]) lag++;
    const left = difference[lag - 1];
    const center = difference[lag];
    const right = difference[Math.min(lag + 1, maxLag)];
    const denominator = 2 * (2 * center - right - left);
    const offset = denominator === 0 ? 0 : (right - left) / denominator;
    const hz = sampleRate / (lag + Math.max(-0.5, Math.min(0.5, offset)));
    if (hz < MIN_PITCH_HZ || hz > MAX_PITCH_HZ) return null;
    return { hz, periodicity: Math.max(0, Math.min(1, 1 - center)) };
  }
  return null;
}

type Frame = { startMs: number; db: number; pitch: { hz: number; periodicity: number } | null };

/** PCM must be resampled by a proper decoder to 8 kHz before entering this bounded worker. */
export function analyzeAudioSamples(samples: Float32Array, sampleRate = AUDIO_SAMPLE_RATE, capture: Partial<AudioCaptureSettings> = {}): AudioDelivery {
  const settings = normalizeCaptureSettings(capture);
  const durationMs = Math.round(samples.length / sampleRate * 1000);
  if (sampleRate !== AUDIO_SAMPLE_RATE || !Number.isFinite(durationMs)) return unavailableAudio("invalid-samples", settings);
  if (durationMs > MAX_ANALYSIS_DURATION_MS) return unavailableAudio("too-long", settings, durationMs);
  const base: AudioDelivery = { ...unavailableAudio("too-short", settings, durationMs), status: "insufficient" };
  if (durationMs < 1500) return base;
  let clipped = 0;
  for (const sample of samples) {
    if (!Number.isFinite(sample) || Math.abs(sample) > 4) return unavailableAudio("invalid-samples", settings, durationMs);
    if (Math.abs(sample) >= 0.99) clipped++;
  }
  base.clippedFraction = clipped / samples.length;
  if (base.clippedFraction > MAX_CLIPPED_FRACTION) return { ...base, reason: "clipping" };

  const frameSize = FRAME_MS * sampleRate / 1000;
  const hop = HOP_MS * sampleRate / 1000;
  const frames: Frame[] = [];
  for (let start = 0; start + frameSize <= samples.length; start += hop) {
    const frame = samples.subarray(start, start + frameSize);
    let mean = 0;
    for (const value of frame) mean += value;
    mean /= frame.length;
    let energy = 0;
    for (const value of frame) energy += (value - mean) ** 2;
    const db = Math.max(-120, 10 * Math.log10(energy / frame.length || 1e-12));
    frames.push({ startMs: start / sampleRate * 1000, db, pitch: db >= MIN_RMS_DB ? estimatePitch(frame, sampleRate) : null });
  }
  const voiced = frames.filter((frame) => frame.pitch !== null);
  base.voicedFraction = voiced.length / frames.length;
  if (voiced.length * HOP_MS < 1000 || base.voicedFraction < 0.2) return { ...base, reason: "insufficient-voice" };

  const windows: AudioWindow[] = [];
  for (let startMs = 0; startMs < durationMs; startMs += AUDIO_WINDOW_MS) {
    const endMs = Math.min(durationMs, startMs + AUDIO_WINDOW_MS);
    const all = frames.filter((frame) => frame.startMs >= startMs && frame.startMs < endMs);
    const valid = all.filter((frame) => frame.pitch !== null);
    if (valid.length * HOP_MS < 1000 || valid.length / all.length < 0.35) continue;
    const pitches = valid.map((frame) => frame.pitch!.hz);
    const low = percentile(pitches, 0.1);
    const high = percentile(pitches, 0.9);
    const midpoint = (startMs + endMs) / 2;
    const first = valid.filter((frame) => frame.startMs < midpoint);
    const last = valid.filter((frame) => frame.startMs >= midpoint);
    windows.push({
      startMs, endMs,
      voicedMs: Math.min(endMs - startMs, valid.length * HOP_MS),
      voicedFraction: valid.length / all.length,
      periodicity: percentile(valid.map((frame) => frame.pitch!.periodicity), 0.5),
      pitchLowHz: low, pitchHighHz: high,
      pitchSpreadSemitones: 12 * Math.log2(high / low),
      rmsDb: percentile(valid.map((frame) => frame.db), 0.5),
      energyDeltaDb: settings.autoGainControl === false && first.length >= 8 && last.length >= 8
        ? percentile(last.map((frame) => frame.db), 0.5) - percentile(first.map((frame) => frame.db), 0.5)
        : null,
    });
  }
  return { ...base, status: windows.length ? "available" : "insufficient", reason: windows.length ? null : "insufficient-voice", windows };
}
