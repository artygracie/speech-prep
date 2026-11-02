import { parseRehearsalReview } from "./feedback";
import type { RehearsalReview } from "./types";

export type ReviewEvent = { type: "metrics" | "complete"; review: RehearsalReview } | { type: "error"; message: string };

export function encodeReviewEvent(event: ReviewEvent): Uint8Array {
  return new TextEncoder().encode(`${JSON.stringify(event)}\n`);
}

function parseEvent(line: string): ReviewEvent {
  const event = JSON.parse(line) as Record<string, unknown>;
  if (event.type === "error" && typeof event.message === "string" && event.message.length <= 500) return { type: "error", message: event.message };
  if (event.type === "metrics" || event.type === "complete") {
    const review = parseRehearsalReview(event.review);
    if (review && (event.type !== "complete" || review.feedback)) return { type: event.type, review };
  }
  throw new Error("The feedback response was incomplete. Try processing this recording again.");
}

/** Handles UTF-8 and newline boundaries independently; a truncated stream is not success. */
export async function readReviewStream(body: ReadableStream<Uint8Array>, onEvent: (event: ReviewEvent) => void): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let terminal = false;
  let size = 0;
  const consume = (line: string) => {
    if (!line.trim()) return;
    if (terminal) throw new Error("Unexpected feedback after completion.");
    const event = parseEvent(line);
    terminal = event.type !== "metrics";
    onEvent(event);
  };
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 2_000_000) throw new Error("The feedback response was too large.");
      buffer += decoder.decode(value, { stream: true });
      let end: number;
      while ((end = buffer.indexOf("\n")) >= 0) { consume(buffer.slice(0, end)); buffer = buffer.slice(end + 1); }
    }
    buffer += decoder.decode();
    consume(buffer);
    if (!terminal) throw new Error("The connection ended before coaching finished. Your recording is still here.");
  } finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
}
