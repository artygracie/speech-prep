import type { SessionMode } from "../modes";
import type { PracticeContext, PracticeGoal } from "./types";

export const PRACTICE_GOALS: readonly PracticeGoal[] = ["delivery", "memory", "pace", "fillers", "pause", "vocal-variety"];

export function isPracticeGoal(value: unknown): value is PracticeGoal {
  return PRACTICE_GOALS.includes(value as PracticeGoal);
}

/** Legacy sessions have no context and represent a full rehearsal. */
export function parsePracticeContext(raw: unknown): PracticeContext | null {
  if (raw == null) return null;
  if (typeof raw !== "object" || Array.isArray(raw)) throw new Error("Invalid practice context.");
  const value = raw as Record<string, unknown>;
  if (value.version !== 1 || !isPracticeGoal(value.goal) || !Array.isArray(value.sectionIds)
    || value.sectionIds.length > 100
    || value.sectionIds.some((id) => typeof id !== "string" || !id.trim() || id.length > 128)
    || new Set(value.sectionIds).size !== value.sectionIds.length
    || !(value.sourceSessionId === null || (typeof value.sourceSessionId === "string" && value.sourceSessionId.length > 0 && value.sourceSessionId.length <= 128))) {
    throw new Error("Invalid practice context.");
  }
  return { version: 1, sectionIds: [...value.sectionIds] as string[], goal: value.goal, sourceSessionId: value.sourceSessionId };
}

/** Fail closed: an outdated scope must never become a whole-speech attempt. */
export function scopePracticeSections<T extends { id: string }>(sections: T[], context: PracticeContext | null): T[] {
  if (!context?.sectionIds.length) return sections;
  const ids = new Set(context.sectionIds);
  if (context.sectionIds.some((id) => !sections.some((section) => section.id === id))) {
    throw new Error("This practice section belongs to an older script. Open the latest script and choose a section again.");
  }
  return sections.filter((section) => ids.has(section.id));
}

export function isFullSpeechPractice(raw: unknown): boolean {
  try { return (parsePracticeContext(raw)?.sectionIds.length ?? 0) === 0; }
  catch { return false; }
}

export function practiceHref(input: { speechId: string; sourceSessionId: string; sectionId?: string | null; mode: SessionMode; goal: PracticeGoal }): string {
  const params = new URLSearchParams({ from_session: input.sourceSessionId, mode: input.mode, goal: input.goal });
  if (input.sectionId) params.set("section", input.sectionId);
  return `/app/speeches/${encodeURIComponent(input.speechId)}/record?${params}`;
}
