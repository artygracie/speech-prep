import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { RehearsalReview, formatTime } from "./rehearsal-review";
import { exampleReview } from "@/lib/rehearsal/demo-example";

describe("shared rehearsal review", () => {
  it("shows measured fillers, one focused action, playback, and collapsed detail", () => {
    const html = renderToStaticMarkup(<RehearsalReview review={exampleReview} audioUrl="/demo/example.mp3" practiceHref="/practice" />);
    expect(html).toContain("Hesitations"); expect(html).toContain("Practice this section");
    expect(html).toContain("Hear this moment at"); expect(html).toContain("<audio");
    expect(html).toContain("<details"); expect(html).not.toContain("<details open");
    expect(html).not.toContain("WPM variance");
  });
  it("renders useful results while coaching is pending", () => {
    const html = renderToStaticMarkup(<RehearsalReview review={{ analysis: exampleReview.analysis, feedback: null }} pending />);
    expect(html).toContain("Your measurements are ready"); expect(html).toContain("Hesitations");
  });
  it("escapes transcript and quoted user text", () => {
    const html = renderToStaticMarkup(<RehearsalReview review={{ ...exampleReview, analysis: { ...exampleReview.analysis, transcript: '<script>alert("x")</script>' } }} />);
    expect(html).not.toContain('<script>alert'); expect(html).toContain("&lt;script&gt;");
  });
  it("uses native audio player's elapsed whole-second convention", () => {
    expect(formatTime(59999)).toBe("0:59"); expect(formatTime(60000)).toBe("1:00"); expect(formatTime(-2)).toBe("0:00");
  });
});
