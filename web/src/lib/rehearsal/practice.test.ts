import { describe, expect, it } from "vitest";
import { isFullSpeechPractice, parsePracticeContext, practiceHref, scopePracticeSections } from "./practice";
import { analyzeRehearsal } from "./analyze";
import type { PracticeContext } from "./types";

const context: PracticeContext = { version: 1, sectionIds: ["story"], sourceSessionId: "previous", goal: "memory" };
const sections = [
  { id: "open", name: "Opening", body: "Welcome everyone to this wonderful day", position: 0, targetSeconds: 10 },
  { id: "story", name: "Story", body: "We met on a train to the coast and became good friends", position: 1, targetSeconds: 12 },
  { id: "toast", name: "Toast", body: "Please raise your glasses to the happy couple", position: 2, targetSeconds: 10 },
];

describe("practice context", () => {
  it("preserves legacy full-speech scope", () => {
    expect(parsePracticeContext(null)).toBeNull();
    expect(isFullSpeechPractice(null)).toBe(true);
    expect(scopePracticeSections(sections, null)).toEqual(sections);
  });
  it("copies only the versioned data contract", () => {
    const value = parsePracticeContext({ ...context, unexpected: "ignore" });
    expect(value).toEqual(context);
    expect(value?.sectionIds).not.toBe(context.sectionIds);
  });
  it.each([
    "story", { ...context, version: 2 }, { ...context, goal: "confidence" },
    { ...context, sectionIds: ["story", "story"] }, { ...context, sectionIds: [null] },
    { ...context, sourceSessionId: "" }, { ...context, sectionIds: Array.from({ length: 101 }, (_, i) => `${i}`) },
  ])("rejects malformed context %j", (value) => {
    expect(() => parsePracticeContext(value)).toThrow("Invalid practice context");
    expect(isFullSpeechPractice(value)).toBe(false);
  });
  it("does not silently turn a stale section ID into full-speech practice", () => {
    expect(() => scopePracticeSections(sections, { ...context, sectionIds: ["old-id"] })).toThrow("older script");
  });
  it("scopes in script order rather than arbitrary client ordering", () => {
    expect(scopePracticeSections(sections, { ...context, sectionIds: ["toast", "open"] }).map((s) => s.id)).toEqual(["open", "toast"]);
  });
  it("keeps a section drill from being counted toward full-speech readiness", () => {
    expect(isFullSpeechPractice(context)).toBe(false);
    expect(isFullSpeechPractice({ ...context, sectionIds: [] })).toBe(true);
  });
  it("retains source session, goal and memory mode in retry navigation", () => {
    const url = new URL(practiceHref({ speechId: "speech", sourceSessionId: "previous", sectionId: "story", mode: "freestyle", goal: "memory" }), "https://speechprep.ai");
    expect(Object.fromEntries(url.searchParams)).toEqual({ from_session: "previous", mode: "freestyle", goal: "memory", section: "story" });
  });
  it("analyzes only practiced sections, never marks unrelated sections forgotten", () => {
    const scope = scopePracticeSections(sections, parsePracticeContext(context));
    const words = sections[1].body.split(" ").map((word, i) => ({ word, startMs: i * 600, endMs: i * 600 + 350, confidence: 0.99 }));
    const result = analyzeRehearsal({ sections: scope, words, mode: "freestyle", goal: "memory" });
    expect(result.sections.map((s) => s.sectionId)).toEqual(["story"]);
    expect(result.sections[0].recallPercent).toBe(100);
    expect(result.evidence.filter((e) => e.kind === "recall")).toEqual([]);
    expect(result.targetDurationMs).toBe(12000);
  });
});
