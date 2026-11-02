import { describe, expect, it } from "vitest";
import { encodeReviewEvent, readReviewStream, type ReviewEvent } from "./stream";
import { exampleReview } from "./demo-example";

function stream(chunks: Uint8Array[]) { return new ReadableStream<Uint8Array>({ start(controller) { chunks.forEach((chunk) => controller.enqueue(chunk)); controller.close(); } }); }
const encoded = (events: ReviewEvent[]) => new TextEncoder().encode(events.map((event) => new TextDecoder().decode(encodeReviewEvent(event))).join(""));

describe("progressive feedback transport", () => {
  it("delivers measurements before coaching across fragmented UTF-8 and newline chunks", async () => {
    const review = { ...exampleReview, feedback: { ...exampleReview.feedback!, verdict: "Hear the phrase “I did not”" } };
    const bytes = encoded([{ type: "metrics", review: { analysis: review.analysis, feedback: null } }, { type: "complete", review }]);
    const seen: ReviewEvent[] = [];
    await readReviewStream(stream(Array.from(bytes, (byte) => new Uint8Array([byte]))), (event) => seen.push(event));
    expect(seen.map((event) => event.type)).toEqual(["metrics", "complete"]);
    expect(seen[1]).toEqual({ type: "complete", review });
  });
  it("retains measurements when the server reports a coaching error", async () => {
    const seen: ReviewEvent[] = [];
    await readReviewStream(stream([encoded([{ type: "metrics", review: { analysis: exampleReview.analysis, feedback: null } }, { type: "error", message: "Try again" }])]), (event) => seen.push(event));
    expect(seen.map((event) => event.type)).toEqual(["metrics", "error"]);
  });
  it("does not mistake premature EOF for a completed report", async () => {
    await expect(readReviewStream(stream([encoded([{ type: "metrics", review: { analysis: exampleReview.analysis, feedback: null } }])]), () => undefined)).rejects.toThrow("connection ended");
  });
  it("rejects duplicate terminal events", async () => {
    await expect(readReviewStream(stream([encoded([{ type: "complete", review: exampleReview }, { type: "complete", review: exampleReview }])]), () => undefined)).rejects.toThrow("after completion");
  });
  it("rejects corrupt or unbounded evidence before rendering", async () => {
    const data = JSON.stringify({ type: "complete", review: { ...exampleReview, analysis: { ...exampleReview.analysis, durationMs: -1 } } });
    await expect(readReviewStream(stream([new TextEncoder().encode(data)]), () => undefined)).rejects.toThrow("incomplete");
  });
  it("supports a final valid line without a trailing newline", async () => {
    const seen: ReviewEvent[] = [];
    await readReviewStream(stream([new TextEncoder().encode(JSON.stringify({ type: "complete", review: exampleReview }))]), (event) => seen.push(event));
    expect(seen).toHaveLength(1);
  });
});
