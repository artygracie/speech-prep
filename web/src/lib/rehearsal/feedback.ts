import type { CompactFeedback, PracticeGoal, RehearsalAnalysis, RehearsalEvidence, RehearsalReview } from "./types";

const goals: PracticeGoal[] = ["delivery", "memory", "pace", "fillers", "pause", "vocal-variety"];
const kindGoal: Record<RehearsalEvidence["kind"], PracticeGoal> = {
  filler: "fillers", pace: "pace", pause: "pause", recall: "memory", pitch: "vocal-variety", energy: "delivery",
};

/** Rank grounded observations, never manufacture an issue for an already-good take. */
export function priorityCandidates(analysis: RehearsalAnalysis): RehearsalEvidence[] {
  if (analysis.wordCount < 8) return [];
  return analysis.evidence.filter((item) => {
    if (item.confidence < 0.7 || item.sectionId == null) return false;
    if (item.kind === "filler") return analysis.fillerCount >= 3 || analysis.goal === "fillers";
    if (item.kind === "pause") return analysis.goal === "pause";
    // A pitch measurement is not automatically a speaking problem.
    if (item.kind === "pitch") return analysis.goal === "vocal-variety" || item.measure.value < 2;
    return true;
  }).sort((a, b) => {
    const score = (item: RehearsalEvidence) => {
      const goalMatch = kindGoal[item.kind] === analysis.goal ? 100 : 0;
      const rank = { recall: 60, pace: 50, filler: 40, pitch: 30, energy: 20, pause: 10 };
      return goalMatch + rank[item.kind];
    };
    return score(b) - score(a) || a.startMs - b.startMs;
  }).slice(0, 8);
}

const instructions: Record<RehearsalEvidence["kind"], {title: string; instruction: string}> = {
  filler: { title: "Give yourself a quiet beat", instruction: "Listen to this phrase. On the next attempt, pause silently when you need a moment to find the next word." },
  pace: { title: "Give this section more room", instruction: "Read this section again. Leave a brief pause between thoughts so the important words have room to land." },
  pause: { title: "Make this pause intentional", instruction: "Listen to the gap between these words. Rehearse the transition once, keeping the pause only if it serves the thought." },
  recall: { title: "Reconnect this part of the speech", instruction: "Read this section once, then cover it and say the thought in your own words before trying the script again." },
  pitch: { title: "Explore emphasis on this line", instruction: "Listen to the pitch in this passage. Read it again, choosing one important word to emphasize, and compare the sound." },
  energy: { title: "Listen to the level change", instruction: "Replay this passage with your microphone in one position. Check whether the final words are as easy to hear." },
};

export function fallbackFeedback(analysis: RehearsalAnalysis): CompactFeedback {
  if (analysis.wordCount < 8) return {
    version: 1, verdict: "Try a little more of the speech", strength: "Your recording is ready to listen to.",
    priority: null, origin: "measurements",
  };
  const first = priorityCandidates(analysis)[0];
  const allCovered = analysis.sections.length > 0 && analysis.sections.every((section) => (section.recallPercent ?? 0) >= 80);
  const strength = allCovered ? "You got the main wording across."
    : analysis.fillerCount === 0 ? "No clear hesitation sounds were transcribed in this take."
    : "You have a complete recording to listen back to.";
  return {
    version: 1, verdict: first ? instructions[first.kind].title : "Keep what feels natural",
    strength,
    priority: first ? { evidenceId: first.id, ...instructions[first.kind], goal: kindGoal[first.kind] } : null,
    origin: "measurements",
  };
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
const finite = (value: unknown, min = 0, max = Number.MAX_SAFE_INTEGER): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
const text = (value: unknown, max: number): value is string => typeof value === "string" && value.length <= max;

export function parseRehearsalReview(value: unknown): RehearsalReview | null {
  if (!object(value) || !object(value.analysis)) return null;
  const a = value.analysis;
  if (a.version !== 1 || !["with-script", "freestyle"].includes(String(a.mode)) || !goals.includes(a.goal as PracticeGoal) ||
    !finite(a.durationMs, 0, 3_600_000) || !finite(a.targetDurationMs, 0, 86_400_000) ||
    !(a.paceWpm === null || finite(a.paceWpm, 0, 3000)) || !finite(a.fillerCount) || !finite(a.wordCount) ||
    !text(a.transcript, 250_000) || !Array.isArray(a.sections) || !Array.isArray(a.evidence) || !Array.isArray(a.words) ||
    !["pending", "available", "unavailable", "insufficient"].includes(String(a.audioStatus))) return null;
  if (a.sections.length > 500 || a.evidence.length > 20_000 || a.words.length > 30_000) return null;
  if (!Number.isInteger(a.fillerCount) || !Number.isInteger(a.wordCount) || a.wordCount !== a.words.length || a.fillerCount > a.wordCount) return null;
  const sectionIds = new Set<string>();
  for (const s of a.sections) {
    if (!object(s) || !text(s.sectionId, 100) || !s.sectionId || sectionIds.has(s.sectionId) || !text(s.name, 500) ||
      !(s.startMs === null || finite(s.startMs, 0, a.durationMs)) || !(s.endMs === null || finite(s.endMs, 0, a.durationMs)) ||
      !finite(s.durationMs) || !finite(s.targetDurationMs) || !(s.paceWpm === null || finite(s.paceWpm)) ||
      !(s.scriptWordCount === undefined || finite(s.scriptWordCount)) ||
      !finite(s.fillerCount) || !(s.recallPercent === null || finite(s.recallPercent, 0, 100))) return null;
    if ((s.startMs === null) !== (s.endMs === null) || (typeof s.startMs === "number" && typeof s.endMs === "number" && s.endMs <= s.startMs)) return null;
    sectionIds.add(s.sectionId);
  }
  const evidenceIds = new Set<string>();
  for (const e of a.evidence) {
    if (!object(e) || !text(e.id, 150) || evidenceIds.has(e.id) ||
      !["filler", "pace", "pause", "recall", "pitch", "energy"].includes(String(e.kind)) ||
      !["transcript", "recorded-audio"].includes(String(e.source)) ||
      !(e.sectionId === null || (typeof e.sectionId === "string" && sectionIds.has(e.sectionId))) ||
      !finite(e.startMs, 0, a.durationMs) || !finite(e.endMs, e.startMs, a.durationMs + 100) ||
      e.endMs <= e.startMs || !finite(e.confidence, 0, 1) || !text(e.quote, 2000) || !text(e.label, 500) || !text(e.detail, 1000) ||
      !object(e.measure) || !finite(e.measure.value, -200, 1_000_000) ||
      !["count", "wpm", "ms", "percent", "semitones", "db"].includes(String(e.measure.unit))) return null;
    const units: Record<string, string> = { filler: "count", pace: "wpm", pause: "ms", recall: "percent", pitch: "semitones", energy: "db" };
    const acoustic = e.kind === "pitch" || e.kind === "energy";
    if (e.measure.unit !== units[String(e.kind)] || e.source !== (acoustic ? "recorded-audio" : "transcript")) return null;
    evidenceIds.add(e.id);
  }
  let previousStart = -1;
  for (const w of a.words) {
    if (!object(w) || !text(w.word, 1000) || !finite(w.startMs, Math.max(0, previousStart), a.durationMs) || !finite(w.endMs, w.startMs, a.durationMs) || w.endMs <= w.startMs) return null;
    previousStart = w.startMs;
  }
  if (value.feedback !== null) {
    const f = value.feedback;
    if (!object(f) || f.version !== 1 || !text(f.verdict, 120) || !text(f.strength, 200) || !["coach", "measurements"].includes(String(f.origin))) return null;
    if (f.priority !== null) {
      const p = f.priority;
      if (!object(p) || !evidenceIds.has(String(p.evidenceId)) || !text(p.title, 120) || !text(p.instruction, 300) || !goals.includes(p.goal as PracticeGoal)) return null;
    }
  }
  return value as unknown as RehearsalReview;
}

/** Model output can select evidence and phrase an action, never supply measurements. */
export function validateCoachChoice(value: unknown, analysis: RehearsalAnalysis): CompactFeedback | null {
  if (!object(value) || typeof value.evidenceId !== "string" || typeof value.title !== "string" || typeof value.instruction !== "string") return null;
  const evidence = priorityCandidates(analysis).find((item) => item.id === value.evidenceId);
  if (!evidence) return null;
  const title = value.title.trim();
  const instruction = value.instruction.trim();
  if (!title || title.length > 90 || !instruction || instruction.length > 220 || instruction.split(/\s+/).length > 35) return null;
  // These judgments cannot be established by the supplied event. Keep measurements in labels.
  const prohibited = /\d|[%<>]|variance|demo-\d|section[_-]id|monoton|confidence|confident|nervous|anxious|sincer|boring|flat voice|pitch|volume|energy|always|every time|[\u2013\u2014]/i;
  if (prohibited.test(`${title} ${instruction}`)) return null;
  return {
    ...fallbackFeedback(analysis), verdict: title, origin: "coach",
    priority: { evidenceId: evidence.id, title, instruction, goal: kindGoal[evidence.kind] },
  };
}
