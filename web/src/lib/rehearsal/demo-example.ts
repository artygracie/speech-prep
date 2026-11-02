import { SAMPLE_SECTIONS } from "../demo-sample";
import { analyzeRehearsal } from "./analyze";
import { fallbackFeedback } from "./feedback";
import type { RehearsalReview } from "./types";
import example from "./demo-example.json";

// The playable asset and canonical timed words are recorded together. This is
// explicitly a synthesized example, never presented as the visitor's feedback.
const analysis = analyzeRehearsal({
  sections: SAMPLE_SECTIONS.map((section, index) => ({ id: `demo-${index}`, name: section.name, body: section.body, targetSeconds: section.target_seconds, position: index })),
  words: example.words, durationMs: example.durationMs, mode: "with-script", goal: "fillers",
});
export const exampleReview: RehearsalReview = { analysis, feedback: fallbackFeedback(analysis) };
