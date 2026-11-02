import type { PracticeContext, RehearsalAnalysis, SectionResult } from "./types";

export type PracticeComparison = {
  status: "comparable" | "unavailable";
  title: string;
  detail: string;
  before?: number;
  after?: number;
  unit?: string;
  improved?: boolean;
};

export type ComparisonAttempt = {
  scriptVersionId: string;
  context: PracticeContext | null;
  analysis: RehearsalAnalysis;
  priorityEvidenceId?: string;
};

const unavailable = (detail: string): PracticeComparison => ({ status: "unavailable", title: "A fresh comparison", detail });
const sum = (sections: SectionResult[], value: (s: SectionResult) => number) => sections.reduce((total, section) => total + value(section), 0);

/** Compare the recorded passage, never a full speech aggregate to a short drill. */
export function comparePractice(source: ComparisonAttempt, current: ComparisonAttempt): PracticeComparison {
  if (source.scriptVersionId !== current.scriptVersionId) return unavailable("Your script changed. This recording starts a new comparison.");
  if (source.analysis.mode !== current.analysis.mode) return unavailable("The practice mode changed. Compare two attempts with the same script visibility.");
  const ids = current.analysis.sections.map((s) => s.sectionId);
  if (!ids.length || new Set(ids).size !== ids.length) return unavailable("There is not enough section information to compare these attempts.");
  const previous = source.analysis.sections.filter((s) => ids.includes(s.sectionId));
  if (previous.length !== ids.length) return unavailable("The earlier recording did not cover this practice section.");
  if (source.context?.sectionIds.length && (source.context.sectionIds.length !== ids.length || source.context.sectionIds.some((id) => !ids.includes(id)))) {
    return unavailable("These attempts covered different sections.");
  }
  const goal = current.context?.goal ?? current.analysis.goal;
  if (source.context?.sectionIds.length && source.context.goal !== goal) return unavailable("The focus changed. This attempt sets the baseline for your new focus.");
  const afterSections = current.analysis.sections;
  if ([...previous, ...afterSections].some((s) => !Number.isFinite(s.durationMs) || s.durationMs < 3_000 || s.startMs == null || s.endMs == null || !Number.isFinite(s.startMs) || !Number.isFinite(s.endMs) || s.endMs <= s.startMs || s.recallPercent == null || !Number.isFinite(s.recallPercent) || s.recallPercent < 70)) {
    return unavailable("We need a clearer recording of the whole practice section before measuring a change.");
  }
  let before: number;
  let after: number;
  let unit: string;
  let improved: boolean;
  let detail: string;
  if (goal === "fillers") {
    const rate = (analysis: RehearsalAnalysis, sections: SectionResult[]) => {
      const words = analysis.words.filter((word) => sections.some((s) => word.startMs >= s.startMs! && word.endMs <= s.endMs!));
      return words.length >= 10 ? 100 * sum(sections, (s) => s.fillerCount) / words.length : NaN;
    };
    before = rate(source.analysis, previous); after = rate(current.analysis, afterSections); unit = "fillers per 100 words";
    improved = after < before;
    detail = "The same section, adjusted for the number of words spoken. Natural hesitation is normal; listen for whether it distracts.";
  } else if (goal === "pace") {
    const distance = (sections: SectionResult[]) => Math.abs(sum(sections, (s) => s.durationMs - s.targetDurationMs)) / 1000;
    before = distance(previous); after = distance(afterSections); unit = "seconds from target"; improved = after < before;
    detail = "Distance from this section’s intended duration. A smaller difference is closer to your target, whether you needed to slow down or speed up.";
  } else if (goal === "memory") {
    const weighted = [...previous, ...afterSections].every((s) => Number.isFinite(s.scriptWordCount) && s.scriptWordCount! > 0);
    const recall = (sections: SectionResult[]) => weighted
      ? sum(sections, (s) => s.recallPercent! * s.scriptWordCount!) / sum(sections, (s) => s.scriptWordCount!)
      : sum(sections, (s) => s.recallPercent!) / sections.length;
    before = recall(previous); after = recall(afterSections);
    unit = weighted ? "% script recalled" : "% average section recall"; improved = after > before;
    detail = "The same sections with the same script visibility. Wording changes can lower this measure even when the meaning is clear.";
  } else if (goal === "vocal-variety") {
    const spread = (attempt: ComparisonAttempt) => {
      const values = attempt.analysis.evidence.filter((e) => e.kind === "pitch" && e.source === "recorded-audio"
        && e.sectionId != null && ids.includes(e.sectionId) && e.confidence >= 0.7 && e.measure.unit === "semitones")
        .map((e) => e.measure.value).filter(Number.isFinite).sort((a, b) => a - b);
      return values.length ? values[Math.floor(values.length / 2)] : NaN;
    };
    before = spread(source); after = spread(current); unit = "semitones of pitch movement";
    if (!Number.isFinite(before) || !Number.isFinite(after)) return unavailable("Both takes need clear voiced audio before comparing pitch movement.");
    return { status: "comparable", title: "Compare the emphasis", detail: "Typical pitch movement across the same practiced section. More variation is not automatically better; listen for the emphasis you intended.", before: Math.round(before * 10) / 10, after: Math.round(after * 10) / 10, unit };
  } else if (goal === "pause") {
    const focus = source.analysis.evidence.find((e) => e.id === source.priorityEvidenceId && e.kind === "pause" && e.sectionId != null && ids.includes(e.sectionId));
    if (!focus) return unavailable("Choose a specific pause from the earlier take before comparing that transition.");
    const normalize = (word: string) => word.toLowerCase().replace(/[^a-z0-9]/g, "");
    const boundary = focus.quote.split(" … ").map(normalize);
    if (boundary.length !== 2 || boundary.some((word) => !word)) return unavailable("We could not identify the same word boundary in both takes.");
    const matchingGaps = current.analysis.words.flatMap((word, index, words) => {
      const next = words[index + 1];
      const section = afterSections.find((s) => s.sectionId === focus.sectionId);
      if (!next || !section || word.startMs < section.startMs! || next.endMs > section.endMs!
        || normalize(word.word) !== boundary[0] || normalize(next.word) !== boundary[1]) return [];
      return [Math.max(0, next.startMs - word.endMs)];
    });
    if (matchingGaps.length !== 1) return unavailable("We could not unambiguously identify the same pause in this take.");
    before = focus.measure.value / 1000; after = matchingGaps[0] / 1000; unit = "seconds at the same pause";
    return { status: "comparable", title: "Hear the transition again", detail: `The pause between “${focus.quote.replace(" … ", "” and “") }”. A shorter pause is not automatically better; listen for the intention.`, before: Math.round(before * 10) / 10, after: Math.round(after * 10) / 10, unit };
  } else {
    return unavailable("Choose a specific focus for your next take so we can measure that change.");
  }
  if (!Number.isFinite(before) || !Number.isFinite(after)) return unavailable("There is not enough clear speech to compare this focus.");
  before = Math.round(before * 10) / 10; after = Math.round(after * 10) / 10;
  const unchanged = before === after;
  return { status: "comparable", title: unchanged ? "About the same this time" : improved ? "A measurable change" : "Keep practicing this section", detail, before, after, unit, improved: unchanged ? false : improved };
}
