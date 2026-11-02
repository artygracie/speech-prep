import { buildDiff, computeMemoryCheck, computeSectionMetrics, isFillerWord, type TranscriptWord } from "../alignment";
import type { SessionMode } from "../modes";
import type { PracticeGoal, RehearsalAnalysis, RehearsalEvidence, RehearsalSection } from "./types";

export type AnalysisInput = {
  sections: RehearsalSection[];
  words: TranscriptWord[];
  mode: SessionMode;
  goal?: PracticeGoal;
  durationMs?: number;
  audioEvidence?: RehearsalEvidence[];
  audioStatus?: RehearsalAnalysis["audioStatus"];
};

/** Timings must come from canonical ASR, not the browser's interim stream. */
export function validTimedWords(words: TranscriptWord[]): TranscriptWord[] {
  let previousStart = -1;
  return words.filter((word) => {
    if (typeof word.word !== "string" || !word.word.trim() ||
      !Number.isFinite(word.startMs) || !Number.isFinite(word.endMs) ||
      word.startMs < 0 || word.endMs <= word.startMs || word.startMs < previousStart) return false;
    previousStart = word.startMs;
    return true;
  });
}

const round = (value: number) => Math.round(value * 10) / 10;
const transcriptConfidence = (word: TranscriptWord) =>
  word.confidence == null ? 0.8 : Number.isFinite(word.confidence) ? Math.max(0, Math.min(1, word.confidence)) : 0;

/** Shared deterministic measurement layer for demo, saved sessions and comparisons. */
export function analyzeRehearsal(input: AnalysisInput): RehearsalAnalysis {
  const words = validTimedWords(input.words);
  const lastEnd = words.reduce((end, word) => Math.max(end, word.endMs), 0);
  const durationMs = Number.isFinite(input.durationMs) && (input.durationMs ?? 0) >= lastEnd
    ? input.durationMs! : lastEnd;
  const metrics = computeSectionMetrics(input.sections, words);
  const recall = computeMemoryCheck(input.sections, buildDiff(input.sections, words));
  const evidence: RehearsalEvidence[] = [];
  const sections = metrics.map((metric) => {
    const section = input.sections.find((item) => item.id === metric.sectionId)!;
    const recallRow = recall.find((item) => item.sectionId === metric.sectionId);
    const first = metric.wordStartIdx == null ? undefined : words[metric.wordStartIdx];
    const last = metric.wordEndIdx == null ? undefined : words[metric.wordEndIdx];
    return {
      sectionId: metric.sectionId, name: section.name,
      startMs: first?.startMs ?? null, endMs: last?.endMs ?? null,
      durationMs: Math.round(metric.actualSeconds * 1000),
      targetDurationMs: Math.max(0, Math.round(section.targetSeconds * 1000)),
      paceWpm: metric.wpm == null ? null : round(metric.wpm),
      fillerCount: metric.fillerCount,
      recallPercent: Math.round((recallRow?.recall ?? 0) * 100),
      scriptWordCount: recallRow ? recallRow.matchedWords + recallRow.approximateWords + recallRow.skippedWords : 0,
    };
  });

  const sectionAt = (time: number) => sections.find((section) =>
    section.startMs != null && section.endMs != null && time >= section.startMs && time <= section.endMs);

  for (let index = 0; index < words.length; index++) {
    const word = words[index];
    const sectionId = sectionAt(word.startMs)?.sectionId ?? null;
    if (isFillerWord(word.word)) {
      evidence.push({
        id: `filler-${index}`, kind: "filler", source: "transcript", sectionId,
        startMs: Math.max(0, word.startMs - 1500), endMs: Math.min(durationMs, word.endMs + 1500),
        quote: words.slice(Math.max(0, index - 3), index + 4).map((item) => item.word).join(" "),
        label: `“${word.word.replace(/[.,!?]/g, "")}”`,
        detail: "A hesitation sound was transcribed here. Listen to the phrase in context.",
        confidence: transcriptConfidence(word), measure: { value: 1, unit: "count" },
      });
    }
    const previous = words[index - 1];
    const gap = previous ? word.startMs - previous.endMs : 0;
    if (gap >= 1500 && gap <= 15000 && previous) {
      evidence.push({
        id: `pause-${index}`, kind: "pause", source: "transcript", sectionId,
        startMs: Math.max(0, previous.startMs - 700), endMs: Math.min(durationMs, word.endMs + 700),
        quote: `${previous.word} … ${word.word}`,
        label: `${round(gap / 1000)} second pause`,
        detail: "Listen to whether this pause gives the line space or interrupts the thought.",
        confidence: Math.min(transcriptConfidence(previous), transcriptConfidence(word)),
        measure: { value: gap, unit: "ms" },
      });
    }
  }

  for (const section of sections) {
    if (section.startMs == null || section.endMs == null || section.durationMs < 4000) continue;
    const passage = words.filter((word) => word.startMs >= section.startMs! && word.endMs <= section.endMs!);
    const script = input.sections.find((item) => item.id === section.sectionId)!;
    const targetWpm = section.targetDurationMs > 0
      ? script.body.trim().split(/\s+/).length / (section.targetDurationMs / 60000) : 160;
    if (passage.length >= 15 && section.paceWpm != null && section.paceWpm > Math.max(190, targetWpm * 1.15)) {
      evidence.push({
        id: `pace-${section.sectionId}`, kind: "pace", source: "transcript", sectionId: section.sectionId,
        startMs: section.startMs, endMs: Math.min(section.endMs, section.startMs + 12000),
        quote: passage.slice(0, 12).map((word) => word.word).join(" "),
        label: `${Math.round(section.paceWpm)} words/min in ${section.name}`,
        detail: "This section ran faster than its intended pace. Give the important words more room.",
        confidence: 0.9, measure: { value: section.paceWpm, unit: "wpm" },
      });
    }
    if (input.mode === "freestyle" && (section.recallPercent ?? 100) < 80) {
      evidence.push({
        id: `recall-${section.sectionId}`, kind: "recall", source: "transcript", sectionId: section.sectionId,
        startMs: section.startMs, endMs: Math.min(section.endMs, section.startMs + 12000),
        quote: passage.slice(0, 12).map((word) => word.word).join(" "),
        label: `Revisit ${section.name}`,
        detail: "Some scripted words changed or were absent here. A natural paraphrase can still communicate the thought.",
        confidence: 0.8, measure: { value: section.recallPercent ?? 0, unit: "percent" },
      });
    }
  }

  for (const item of input.audioEvidence ?? []) {
    if (item.source !== "recorded-audio" || !["pitch", "energy"].includes(item.kind) ||
      !Number.isFinite(item.startMs) || !Number.isFinite(item.endMs) || item.startMs < 0 ||
      item.endMs <= item.startMs || item.endMs > durationMs + 100 ||
      !Number.isFinite(item.measure.value) || !Number.isFinite(item.confidence) || item.confidence < 0.7 || item.confidence > 1) continue;
    const section = sections.find((section) => section.startMs != null && section.endMs != null &&
      item.endMs > section.startMs && item.startMs < section.endMs &&
      (item.sectionId == null || item.sectionId === section.sectionId));
    evidence.push({ ...item, endMs: Math.min(durationMs, item.endMs), sectionId: section?.sectionId ?? null });
  }

  return {
    version: 1, mode: input.mode, goal: input.goal ?? (input.mode === "freestyle" ? "memory" : "delivery"),
    durationMs, targetDurationMs: sections.reduce((sum, section) => sum + section.targetDurationMs, 0),
    paceWpm: durationMs > 0 && words.length >= 3 ? round(words.length / (durationMs / 60000)) : null,
    fillerCount: words.filter((word) => isFillerWord(word.word)).length, wordCount: words.length,
    sections, evidence, transcript: words.map((word) => word.word).join(" "), words,
    audioStatus: input.audioStatus ?? "unavailable",
  };
}
