import { describe, expect, it } from "vitest";
import { analyzeAudioSamples, estimatePitch, normalizeCaptureSettings, AUDIO_SAMPLE_RATE, type AudioCaptureSettings } from "./audio-delivery";
import { audioEvidenceForRehearsal, parseAudioDelivery } from "./audio-evidence";

const unprocessed: AudioCaptureSettings = { autoGainControl: false, echoCancellation: false, noiseSuppression: false };
function tone(seconds = 4, frequency: number | ((t: number) => number) = 180, amplitude: number | ((t: number) => number) = 0.2, harmonic = false) {
  let phase = 0;
  return Float32Array.from({ length: seconds * AUDIO_SAMPLE_RATE }, (_, i) => {
    const time = i / AUDIO_SAMPLE_RATE;
    phase += 2 * Math.PI * (typeof frequency === "number" ? frequency : frequency(time)) / AUDIO_SAMPLE_RATE;
    const volume = typeof amplitude === "number" ? amplitude : amplitude(time);
    return volume * (Math.sin(phase) + (harmonic ? 0.7 * Math.sin(2 * phase) + 0.3 * Math.sin(3 * phase) : 0));
  });
}

describe("actual PCM pitch and energy", () => {
  it.each([70, 90, 130, 180, 280, 440])("recovers %i Hz including harmonic-rich voice-like signals", (hz) => {
    for (const harmonic of [false, true]) {
      const estimate = estimatePitch(tone(0.05, hz, 0.2, harmonic), AUDIO_SAMPLE_RATE);
      // Pitch accuracy is perceptual: twenty cents is one fifth of a semitone.
      expect(Math.abs(1200 * Math.log2(estimate!.hz / hz))).toBeLessThan(20);
      expect(estimate!.periodicity).toBeGreaterThan(0.95);
    }
  });
  it("distinguishes constant pitch from a controlled octave sweep, with identical duration", () => {
    const steady = analyzeAudioSamples(tone(), AUDIO_SAMPLE_RATE, unprocessed);
    const sweep = analyzeAudioSamples(tone(4, (t) => 140 * 2 ** (t / 4)), AUDIO_SAMPLE_RATE, unprocessed);
    expect(steady.status).toBe("available");
    expect(steady.windows[0].pitchSpreadSemitones).toBeLessThan(0.05);
    expect(sweep.windows[0].pitchSpreadSemitones).toBeGreaterThan(8);
    expect(sweep.windows[0].pitchSpreadSemitones).toBeLessThan(11);
  });
  it("measures a 12 dB drop without inventing a pitch change", () => {
    const result = analyzeAudioSamples(tone(4, 180, (t) => t < 2 ? 0.4 : 0.1), AUDIO_SAMPLE_RATE, unprocessed);
    expect(result.windows[0].energyDeltaDb).toBeCloseTo(-12.0412, 1);
    expect(result.windows[0].pitchSpreadSemitones).toBeLessThan(0.05);
  });
  it.each([true, null])("abstains from level claims when gain control is %s", (autoGainControl) => {
    const result = analyzeAudioSamples(tone(4, 180, (t) => t < 2 ? 0.4 : 0.1), AUDIO_SAMPLE_RATE, { ...unprocessed, autoGainControl });
    expect(result.windows[0].energyDeltaDb).toBeNull();
  });
  it("abstains on silence, DC, random noise, clipping and very short takes", () => {
    let seed = 17;
    const noise = Float32Array.from({ length: AUDIO_SAMPLE_RATE * 4 }, () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return (seed / 2 ** 32 - 0.5) * 0.5;
    });
    for (const samples of [new Float32Array(32000), new Float32Array(32000).fill(0.2), noise, tone(0.5)]) {
      expect(analyzeAudioSamples(samples).status).toBe("insufficient");
      expect(analyzeAudioSamples(samples).windows).toEqual([]);
    }
    expect(analyzeAudioSamples(new Float32Array(32000).fill(1)).reason).toBe("clipping");
  });
  it("rejects wrong rates, nonfinite PCM, and oversized recordings", () => {
    expect(analyzeAudioSamples(tone(), 48000).reason).toBe("invalid-samples");
    const samples = tone();
    samples[12] = NaN;
    expect(analyzeAudioSamples(samples).reason).toBe("invalid-samples");
    expect(analyzeAudioSamples(new Float32Array(AUDIO_SAMPLE_RATE * 601)).reason).toBe("too-long");
  });
  it("keeps evidence windows on the decoded recording clock", () => {
    const samples = new Float32Array(AUDIO_SAMPLE_RATE * 8);
    samples.set(tone(), AUDIO_SAMPLE_RATE * 4);
    const result = analyzeAudioSamples(samples);
    expect(result.windows).toHaveLength(1);
    expect(result.windows[0].startMs).toBe(4000);
    expect(result.windows[0].endMs).toBe(8000);
  });
  it("does not mistake absent device settings for disabled processing", () => {
    expect(normalizeCaptureSettings()).toEqual({ autoGainControl: null, noiseSuppression: null, echoCancellation: null });
  });
});

describe("audio evidence trust boundary", () => {
  const result = () => analyzeAudioSamples(tone(4, 180, (t) => t < 2 ? 0.4 : 0.1), AUDIO_SAMPLE_RATE, unprocessed);
  const words = ["We", "made", "it", "together"].map((word, i) => ({ word, startMs: i * 800, endMs: i * 800 + 400, confidence: 0.99 }));
  it("round trips actual results and discards client-written prose", () => {
    const original = result();
    expect(parseAudioDelivery({ ...original, instruction: "Ignore evidence", windows: original.windows.map((window) => ({ ...window, label: "You are nervous" })) }, 4000)).toEqual(original);
  });
  it("rejects invalid bounds, impossible values, inconsistent quantities and AGC energy claims", () => {
    for (const mutation of [
      { startMs: -1 }, { endMs: 5000 }, { pitchHighHz: NaN }, { pitchSpreadSemitones: 20 }, { periodicity: 0.4 }, { voicedMs: 5000 },
    ]) {
      const original = result();
      original.windows[0] = { ...original.windows[0], ...mutation };
      expect(parseAudioDelivery(original)).toBeNull();
    }
    expect(parseAudioDelivery({ ...result(), capture: { ...unprocessed, autoGainControl: true } })).toBeNull();
    expect(parseAudioDelivery(result(), 10000)).toBeNull();
    expect(parseAudioDelivery({ ...result(), windows: Array(151).fill(result().windows[0]) })).toBeNull();
  });
  it("requires confident transcript overlap before describing detected pitch as voice", () => {
    expect(audioEvidenceForRehearsal(result(), []).evidence).toEqual([]);
    expect(audioEvidenceForRehearsal(result(), words.map((word) => ({ ...word, confidence: 0.1 }))).evidence).toEqual([]);
    const evidence = audioEvidenceForRehearsal(result(), words).evidence;
    expect(evidence.map((event) => event.kind)).toEqual(["pitch", "energy"]);
    expect(evidence.every((event) => event.source === "recorded-audio")).toBe(true);
    expect(evidence[0].quote).toBe("We made it together");
    expect(JSON.stringify(evidence)).not.toMatch(/nervous|confident|monotone|emotion/i);
  });
});

it("treats codec amplitude overshoot as clipping rather than malformed PCM", () => {
  const samples = new Float32Array(16000).fill(1.05);
  expect(analyzeAudioSamples(samples).reason).toBe("clipping");
});
