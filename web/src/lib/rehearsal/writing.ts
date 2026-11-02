import type { RehearsalSection } from "./types";

export type WritingEdit = { id: string; kind: "rephrase"; section_id: string; before: string; after: string; reason: string; provenance: "coach" };

/** Reject invented anchors, ambiguous replacements, overlaps and excessive output. */
export function parseWritingEdits(raw: unknown, sections: Pick<RehearsalSection, "id" | "body">[]): WritingEdit[] | null {
  if (!Array.isArray(raw) || raw.length > 3) return null;
  const edits: WritingEdit[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") return null;
    const value = item as Record<string, unknown>;
    if (typeof value.section_id !== "string" || typeof value.before !== "string" || typeof value.after !== "string" || typeof value.reason !== "string") return null;
    const { section_id, before, after, reason } = value;
    const body = sections.find((s) => s.id === section_id)?.body;
    if (!body || !before.trim() || !after.trim() || !reason.trim() || before.length > 600 || after.length > 800 || reason.length > 240 || before === after) return null;
    const start = body.indexOf(before);
    if (start < 0 || body.indexOf(before, start + 1) >= 0) return null;
    if (edits.some((e) => e.section_id === section_id && start < body.indexOf(e.before) + e.before.length && body.indexOf(e.before) < start + before.length)) return null;
    edits.push({ id: `writing-${edits.length + 1}`, kind: "rephrase", section_id, before, after, reason, provenance: "coach" });
  }
  return edits;
}
