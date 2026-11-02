import type { TranscriptWord } from "../alignment";
import type { SessionMode } from "../modes";

export type PracticeGoal = "delivery" | "memory" | "pace" | "fillers" | "pause" | "vocal-variety";

/** Empty sectionIds means the full version. IDs always refer to that version. */
export type PracticeContext = {
  version: 1;
  sectionIds: string[];
  goal: PracticeGoal;
  sourceSessionId: string | null;
};

export type EvidenceKind = "filler" | "pace" | "pause" | "recall" | "pitch" | "energy";

export type RehearsalEvidence = {
  id: string;
  kind: EvidenceKind;
  source: "transcript" | "recorded-audio";
  sectionId: string | null;
  startMs: number;
  endMs: number;
  quote: string;
  label: string;
  detail: string;
  confidence: number;
  /** Comparable quantity; its meaning and unit are explicit. */
  measure: { value: number; unit: "count" | "wpm" | "ms" | "percent" | "semitones" | "db" };
};

export type RehearsalSection = {
  id: string;
  name: string;
  body: string;
  targetSeconds: number;
  position: number;
};

export type SectionResult = {
  sectionId: string;
  name: string;
  startMs: number | null;
  endMs: number | null;
  durationMs: number;
  targetDurationMs: number;
  paceWpm: number | null;
  fillerCount: number;
  recallPercent: number | null;
  /** Scripted-token denominator used for recall; absent on historical results. */
  scriptWordCount?: number;
};

export type RehearsalAnalysis = {
  version: 1;
  mode: SessionMode;
  goal: PracticeGoal;
  durationMs: number;
  targetDurationMs: number;
  paceWpm: number | null;
  fillerCount: number;
  wordCount: number;
  sections: SectionResult[];
  evidence: RehearsalEvidence[];
  transcript: string;
  words: TranscriptWord[];
  audioStatus: "pending" | "available" | "unavailable" | "insufficient";
};

export type CompactFeedback = {
  version: 1;
  verdict: string;
  strength: string;
  priority: null | {
    evidenceId: string;
    title: string;
    instruction: string;
    goal: PracticeGoal;
  };
  origin: "coach" | "measurements";
};

export type RehearsalReview = {
  analysis: RehearsalAnalysis;
  feedback: CompactFeedback | null;
};
