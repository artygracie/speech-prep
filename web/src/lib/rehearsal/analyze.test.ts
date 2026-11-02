import { describe, expect, it } from "vitest";
import { analyzeRehearsal, validTimedWords } from "./analyze";
import { fallbackFeedback, parseRehearsalReview, priorityCandidates, validateCoachChoice } from "./feedback";
import type { RehearsalEvidence, RehearsalSection } from "./types";

const script = "I like the way we came together to celebrate our friends today";
const sections: RehearsalSection[] = [{ id: "opening", name: "Opening", body: script, position: 0, targetSeconds: 10 }];
const timed = (text: string, step = 500) => text.split(" ").map((word, i) => ({ word, startMs: i * step, endMs: i * step + 200, confidence: 0.99 }));
const analyze = (text = script) => analyzeRehearsal({ sections, words: timed(text), mode: "with-script" });

describe("canonical rehearsal measurements", () => {
  it("preserves ordinary like while counting explicit hesitation sounds with playable evidence", () => {
    const result = analyze("Um I like the way uh we came together to celebrate our friends um today");
    expect(result.fillerCount).toBe(3);
    expect(result.sections[0].fillerCount).toBe(3);
    expect(result.evidence.filter((e) => e.kind === "filler")).toHaveLength(3);
    expect(result.evidence.every((e) => e.startMs >= 0 && e.endMs <= result.durationMs)).toBe(true);
    expect(fallbackFeedback(result).priority?.goal).toBe("fillers");
  });
  it("does not judge one incidental filler or demand improvement on an ordinary take", () => {
    expect(fallbackFeedback(analyze()).priority).toBeNull();
    expect(fallbackFeedback(analyze(`um ${script}`)).priority).toBeNull();
  });
  it("keeps empty and tiny takes honest and finite", () => {
    for (const text of ["", "Hello", "Hello there"]) {
      const result = analyze(text);
      expect(result.paceWpm).toBeNull();
      expect(fallbackFeedback(result).priority).toBeNull();
      expect(parseRehearsalReview({ analysis: result, feedback: fallbackFeedback(result) })).not.toBeNull();
    }
  });
  it("rejects invalid/out-of-order word timings and neutralizes nonfinite confidence", () => {
    const words = [...timed("hello there"), { word: "bad", startMs: 100, endMs: 150 }, { word: "bad", startMs: -1, endMs: 0 }, { word: "bad", startMs: 1000, endMs: Infinity }];
    expect(validTimedWords(words)).toHaveLength(2);
    const result = analyzeRehearsal({ sections, mode: "with-script", words: timed(`um ${script}`).map((word) => ({ ...word, confidence: NaN })) });
    expect(result.evidence[0].confidence).toBe(0);
    expect(parseRehearsalReview({ analysis: result, feedback: fallbackFeedback(result) })).not.toBeNull();
  });
  it("uses recording duration including trailing silence for whole-take pace", () => {
    const result = analyzeRehearsal({ sections, mode: "with-script", words: timed(script), durationMs: 20_000 });
    expect(result.durationMs).toBe(20_000);
    expect(result.paceWpm).toBe(36);
    expect(result.sections[0].durationMs).toBe(5700);
  });
  it("analyzes only sections passed in the persisted scope", () => {
    const result = analyzeRehearsal({ sections, mode: "freestyle", words: timed(script) });
    expect(result.sections).toHaveLength(1);
    expect(result.sections[0].recallPercent).toBe(100);
    expect(result.evidence.some((e) => e.kind === "recall")).toBe(false);
  });
  it("observes a pause without presuming forgetting or interrupting the speaker", () => {
    const words = timed(script).map((word, i) => i >= 3 ? { ...word, startMs: word.startMs + 2000, endMs: word.endMs + 2000 } : word);
    const result = analyzeRehearsal({ sections, mode: "with-script", words });
    expect(result.evidence.some((e) => e.kind === "pause")).toBe(true);
    expect(priorityCandidates(result).some((e) => e.kind === "pause")).toBe(false);
    expect(fallbackFeedback({ ...result, goal: "pause" }).priority?.goal).toBe("pause");
  });
  it("cannot turn uniform word timing into vocal tone analysis", () => {
    expect(analyze().evidence.some((e) => e.kind === "pitch" || e.kind === "energy")).toBe(false);
    expect(analyze().audioStatus).toBe("unavailable");
  });
  it("does not turn healthy pitch variation into obligatory coaching", () => {
    const result = analyze();
    const pitch: RehearsalEvidence = { id: "audio-pitch-0", kind: "pitch", source: "recorded-audio", sectionId: "opening", startMs: 0, endMs: 4000, quote: "I like the way", label: "Pitch movement", detail: "Recorded pitch movement", confidence: 0.99, measure: { value: 8, unit: "semitones" } };
    result.evidence.push(pitch);
    expect(fallbackFeedback(result).priority).toBeNull();
    expect(fallbackFeedback({ ...result, goal: "vocal-variety" }).priority?.goal).toBe("vocal-variety");
    pitch.measure.value = 0.5;
    expect(fallbackFeedback(result).priority?.goal).toBe("vocal-variety");
  });
});

describe("review and model output boundaries", () => {
  const result = () => analyze(`Um ${script} uh um`);
  it("round trips a partial and a complete review", () => {
    const analysis = result();
    for (const feedback of [null, fallbackFeedback(analysis)]) expect(parseRehearsalReview({ analysis, feedback })).toEqual({ analysis, feedback });
  });
  it("rejects malformed or malicious stored review shapes", () => {
    for (const value of [null, [], {}, { analysis: {} }, { analysis: result() }, { analysis: result(), feedback: {} }]) expect(parseRehearsalReview(value)).toBeNull();
    for (const mutation of [{ durationMs: Infinity }, { goal: "emotion" }, { evidence: [{ id: "bad" }] }, { words: [{ word: "hi", startMs: -1, endMs: 4 }] }]) {
      expect(parseRehearsalReview({ analysis: { ...result(), ...mutation }, feedback: null })).toBeNull();
    }
    const analysis = result();
    analysis.evidence.push(analysis.evidence[0]);
    expect(parseRehearsalReview({ analysis, feedback: null })).toBeNull();
  });
  it("accepts concise choice of an existing observation and owns the goal", () => {
    const analysis = result();
    const response = validateCoachChoice({ evidenceId: analysis.evidence[0].id, title: "Leave a quiet beat", instruction: "Practice this phrase with a silent pause between thoughts.", goal: "memory" }, analysis);
    expect(response?.priority?.goal).toBe("fillers");
    expect(response?.origin).toBe("coach");
    expect(response?.strength).toBe(fallbackFeedback(analysis).strength);
  });
  it.each(["You sound nervous", "Slow to 140 words per minute", "Your pitch is flat", "WPM variance is low", "You always stumble here", "Practice — then retry"])("rejects unsupported model copy: %s", (title) => {
    const analysis = result();
    expect(validateCoachChoice({ evidenceId: analysis.evidence[0].id, title, instruction: "Read again." }, analysis)).toBeNull();
  });
  it("rejects nonexistent evidence, excessive prose, and unwarranted issues", () => {
    const analysis = result();
    for (const value of [
      { evidenceId: "invented", title: "Practice again", instruction: "Read again." },
      { evidenceId: analysis.evidence[0].id, title: "Practice again", instruction: "word ".repeat(40) },
    ]) expect(validateCoachChoice(value, analysis)).toBeNull();
    expect(validateCoachChoice({ evidenceId: "filler-0", title: "Practice again", instruction: "Read again." }, analyze(`um ${script}`))).toBeNull();
  });
});
