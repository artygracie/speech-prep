import type { TranscriptWord } from "../alignment";
import type { RehearsalAnalysis, RehearsalEvidence, SectionResult } from "./types";
import { AUDIO_SAMPLE_RATE, AUDIO_WINDOW_MS, MAX_ANALYSIS_DURATION_MS, type AudioDelivery, type AudioUnavailableReason, type AudioWindow } from "./audio-delivery";

const REASONS: AudioUnavailableReason[] = ["decode-failed", "unsupported", "timeout", "cancelled", "too-long", "invalid-samples", "too-short", "insufficient-voice", "clipping"];
const object = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const number = (value: unknown, min: number, max: number): value is number => typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
const setting = (value: unknown): value is boolean | null => value === null || typeof value === "boolean";

/** Untrusted clients submit numbers and capture metadata, never coaching prose. */
export function parseAudioDelivery(value: unknown, expectedDurationMs?: number): AudioDelivery | null {
  if (!object(value) || value.version !== 1 || value.source !== "recorded-audio" || !["available", "unavailable", "insufficient"].includes(value.status as string)) return null;
  if (!number(value.durationMs, 0, MAX_ANALYSIS_DURATION_MS * 2) || value.sampleRate !== AUDIO_SAMPLE_RATE || !number(value.clippedFraction, 0, 1) || !number(value.voicedFraction, 0, 1)) return null;
  if (value.reason !== null && !REASONS.includes(value.reason as AudioUnavailableReason)) return null;
  if (!object(value.capture) || !setting(value.capture.autoGainControl) || !setting(value.capture.echoCancellation) || !setting(value.capture.noiseSuppression)) return null;
  if (!Array.isArray(value.windows) || value.windows.length > Math.ceil(MAX_ANALYSIS_DURATION_MS / AUDIO_WINDOW_MS)) return null;
  if (value.status === "available" && (value.reason !== null || value.durationMs < 1500 || value.durationMs > MAX_ANALYSIS_DURATION_MS || value.windows.length === 0 || value.voicedFraction < 0.2 || value.clippedFraction > 0.01)) return null;
  if (value.status !== "available" && (value.reason === null || value.windows.length !== 0)) return null;
  if (value.status === "available" && expectedDurationMs !== undefined && (!number(expectedDurationMs, 0, MAX_ANALYSIS_DURATION_MS) || Math.abs(value.durationMs - expectedDurationMs) > Math.max(1500, expectedDurationMs * 0.1))) return null;
  const windows: AudioWindow[] = [];
  let previousEnd = 0;
  for (const candidate of value.windows) {
    if (!object(candidate) || !number(candidate.startMs, previousEnd, value.durationMs) || !number(candidate.endMs, candidate.startMs + 1000, value.durationMs) || candidate.endMs - candidate.startMs > AUDIO_WINDOW_MS) return null;
    const duration = candidate.endMs - candidate.startMs;
    if (!number(candidate.voicedMs, 1000, duration) || !number(candidate.voicedFraction, 0.35, 1) || !number(candidate.periodicity, 0.88, 1) || !number(candidate.pitchLowHz, 65, 500) || !number(candidate.pitchHighHz, candidate.pitchLowHz, 500) || !number(candidate.pitchSpreadSemitones, 0, 36) || !number(candidate.rmsDb, -50, 0)) return null;
    if (Math.abs(candidate.pitchSpreadSemitones - 12 * Math.log2(candidate.pitchHighHz / candidate.pitchLowHz)) > 0.01) return null;
    if (candidate.energyDeltaDb !== null && (value.capture.autoGainControl !== false || !number(candidate.energyDeltaDb, -60, 60))) return null;
    // Deliberately project individual fields: discard unexpected prose or object properties.
    windows.push({ startMs: candidate.startMs, endMs: candidate.endMs, voicedMs: candidate.voicedMs, voicedFraction: candidate.voicedFraction, periodicity: candidate.periodicity, pitchLowHz: candidate.pitchLowHz, pitchHighHz: candidate.pitchHighHz, pitchSpreadSemitones: candidate.pitchSpreadSemitones, rmsDb: candidate.rmsDb, energyDeltaDb: candidate.energyDeltaDb });
    previousEnd = candidate.endMs;
  }
  return { version: 1, source: "recorded-audio", status: value.status as AudioDelivery["status"], reason: value.reason as AudioDelivery["reason"], durationMs: value.durationMs, sampleRate: AUDIO_SAMPLE_RATE, capture: { autoGainControl: value.capture.autoGainControl, noiseSuppression: value.capture.noiseSuppression, echoCancellation: value.capture.echoCancellation }, clippedFraction: value.clippedFraction, voicedFraction: value.voicedFraction, windows };
}

export function audioEvidenceForRehearsal(audio: AudioDelivery | null, words: TranscriptWord[], sections: SectionResult[] = []): { evidence: RehearsalEvidence[]; status: RehearsalAnalysis["audioStatus"] } {
  if (!audio || audio.status !== "available") return { evidence: [], status: audio?.status ?? "unavailable" };
  const evidence: RehearsalEvidence[] = [];
  for (const window of audio.windows) {
    const spoken = words.filter((word) => word.startMs >= window.startMs && word.endMs <= window.endMs && (word.confidence ?? 1) >= 0.7);
    if (spoken.length < 3 || window.voicedMs < 2000 || window.voicedFraction < 0.5) continue;
    const section = sections.find((section) => section.startMs !== null && section.endMs !== null && spoken[0].startMs >= section.startMs && spoken[spoken.length - 1].endMs <= section.endMs);
    const shared = { source: "recorded-audio" as const, sectionId: section?.sectionId ?? null, startMs: window.startMs, endMs: window.endMs, quote: spoken.map((word) => word.word).join(" ").slice(0, 240), confidence: window.periodicity };
    evidence.push({ ...shared, id: `audio-pitch-${window.startMs}`, kind: "pitch", label: "Pitch movement", detail: `The detected pitch moved across ${window.pitchSpreadSemitones.toFixed(1)} semitones here. Listen before choosing where to add emphasis.`, measure: { value: window.pitchSpreadSemitones, unit: "semitones" } });
    if (window.energyDeltaDb !== null && audio.capture.autoGainControl === false && Math.abs(window.energyDeltaDb) >= 4) {
      evidence.push({ ...shared, id: `audio-energy-${window.startMs}`, kind: "energy", label: "Recorded level changed", detail: `The recorded voice level ${window.energyDeltaDb < 0 ? "fell" : "rose"} by ${Math.abs(window.energyDeltaDb).toFixed(1)} dB across this moment. Microphone movement can also change the level.`, measure: { value: window.energyDeltaDb, unit: "db" } });
    }
  }
  return { evidence, status: evidence.length ? "available" : "insufficient" };
}
