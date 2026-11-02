"use client";
import type { EvidenceKind } from "@/lib/rehearsal/types";
export type ReviewSource = "saved" | "demo" | "sample";
export type ReviewEventName = "rehearsal_first_result" | "rehearsal_final_result" | "rehearsal_evidence_play" | "rehearsal_practice_click" | "demo_retry";
/** Deliberately excludes identifiers, script content, quotes and playback URLs. */
export function trackReviewEvent(name: ReviewEventName, source: ReviewSource, kind?: EvidenceKind) {
  const props: Record<string, string> = { source: ["saved", "demo", "sample"].includes(source) ? source : "saved" };
  if (kind && ["filler", "pace", "pause", "recall", "pitch", "energy"].includes(kind)) props.evidence_kind = kind;
  try {
    const body = JSON.stringify({ name, props });
    if (typeof navigator !== "undefined" && navigator.sendBeacon?.("/api/t", new Blob([body], { type: "application/json" }))) return;
    void fetch("/api/t", { method: "POST", body, headers: { "Content-Type": "application/json" }, keepalive: true }).catch(() => {});
  } catch { /* Analytics cannot interrupt rehearsal or playback. */ }
}
