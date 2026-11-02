import { describe, expect, it } from "vitest";
import { comparePractice, type ComparisonAttempt } from "./comparison";
import type { PracticeGoal, RehearsalEvidence } from "./types";

function attempt(goal: PracticeGoal = "fillers", sectionIds = ["story"]): ComparisonAttempt {
  return {
    scriptVersionId: "v1", context: { version: 1, sectionIds, goal, sourceSessionId: "before" },
    analysis: {
      version: 1, mode: "with-script", goal, durationMs: 12000, targetDurationMs: 12000,
      paceWpm: 100, fillerCount: 3, wordCount: 20, transcript: "", audioStatus: "available", evidence: [],
      sections: [{ sectionId: "story", name: "Story", startMs: 0, endMs: 12000, durationMs: 12000, targetDurationMs: 12000, paceWpm: 100, fillerCount: 3, recallPercent: 100 }],
      words: Array.from({ length: 20 }, (_, i) => ({ word: `word${i}`, startMs: i * 600, endMs: i * 600 + 250, confidence: 0.99 })),
    },
  };
}
function evidence(kind: RehearsalEvidence["kind"], value: number): RehearsalEvidence {
  return { id: `${kind}-1`, kind, source: kind === "pitch" ? "recorded-audio" : "transcript", sectionId: "story", startMs: 0, endMs: 6000,
    quote: "word1 … word2", label: "Measured moment", detail: "", confidence: 0.95, measure: { value, unit: kind === "pitch" ? "semitones" : "ms" } };
}

describe("practice comparisons", () => {
  it("weights recall by script length rather than giving a short section equal influence", () => {
    const before = attempt("memory", ["story", "ending"]); const after = attempt("memory", ["story", "ending"]);
    for (const take of [before, after]) {
      take.analysis.sections[0].scriptWordCount = 90;
      take.analysis.sections.push({ ...take.analysis.sections[0], sectionId: "ending", scriptWordCount: 10 });
    }
    before.analysis.sections[0].recallPercent = 80;
    after.analysis.sections[0].recallPercent = 90;
    after.analysis.sections[1].recallPercent = 70;
    expect(comparePractice(before, after)).toMatchObject({ before: 82, after: 88, unit: "% script recalled", improved: true });
  });
  it("normalizes fillers so a short recording does not look better just for having fewer words", () => {
    const before = attempt(); const after = attempt();
    after.analysis.words = after.analysis.words.slice(0, 10);
    after.analysis.sections[0].fillerCount = 2;
    const result = comparePractice(before, after);
    expect(result).toMatchObject({ before: 15, after: 20, improved: false, unit: "fillers per 100 words" });
  });
  it("can compare a previous full take's same section against a scoped retry", () => {
    const before = attempt("pace", []); const after = attempt("pace");
    before.analysis.sections[0].durationMs = 8000;
    after.analysis.sections[0].durationMs = 11000;
    expect(comparePractice(before, after)).toMatchObject({ before: 4, after: 1, improved: true });
  });
  it("rewards approaching the pace target from either direction", () => {
    const before = attempt("pace"); const after = attempt("pace");
    before.analysis.sections[0].durationMs = 16000;
    after.analysis.sections[0].durationMs = 13000;
    expect(comparePractice(before, after)).toMatchObject({ before: 4, after: 1, improved: true });
  });
  it.each(["version", "mode", "scope", "goal", "coverage", "time"])("rejects incomparable %s", (reason) => {
    const before = attempt(); const after = attempt();
    if (reason === "version") after.scriptVersionId = "v2";
    if (reason === "mode") after.analysis.mode = "freestyle";
    if (reason === "scope") before.context!.sectionIds = ["opening"];
    if (reason === "goal") before.context!.goal = "pace";
    if (reason === "coverage") after.analysis.sections[0].recallPercent = 20;
    if (reason === "time") after.analysis.sections[0].durationMs = NaN;
    expect(comparePractice(before, after).status).toBe("unavailable");
  });
  it("reports pitch differences without equating more variation with better speaking", () => {
    const before = attempt("vocal-variety"); const after = attempt("vocal-variety");
    before.analysis.evidence = [evidence("pitch", 2)]; after.analysis.evidence = [evidence("pitch", 5)];
    const result = comparePractice(before, after);
    expect(result).toMatchObject({ status: "comparable", before: 2, after: 5 });
    expect(result.improved).toBeUndefined();
    expect(result.detail).toContain("not automatically better");
  });
  it("does not compare vocal variation without actual audio evidence on both takes", () => {
    const before = attempt("vocal-variety"); const after = attempt("vocal-variety");
    before.analysis.evidence = [evidence("pitch", 2)];
    expect(comparePractice(before, after).status).toBe("unavailable");
  });
  it("measures the same pause boundary even when the new gap is below the reporting threshold", () => {
    const before = attempt("pause"); const after = attempt("pause");
    before.analysis.evidence = [evidence("pause", 2000)]; before.priorityEvidenceId = "pause-1";
    const result = comparePractice(before, after);
    expect(result).toMatchObject({ status: "comparable", before: 2, after: 0.4 });
    expect(result.improved).toBeUndefined();
  });
  it("refuses an ambiguous repeated pause boundary", () => {
    const before = attempt("pause"); const after = attempt("pause");
    before.analysis.evidence = [evidence("pause", 2000)]; before.priorityEvidenceId = "pause-1";
    after.analysis.words[5].word = "word1"; after.analysis.words[6].word = "word2";
    expect(comparePractice(before, after).status).toBe("unavailable");
  });
});
