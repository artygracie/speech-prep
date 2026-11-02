import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ create: vi.fn(), constructor: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@anthropic-ai/sdk", () => ({ default: class {
  messages = { create: mocks.create };
  constructor(options: unknown) { mocks.constructor(options); }
} }));
import { analyzeRehearsal } from "./analyze";
import { fallbackFeedback } from "./feedback";
import { COACH_DEADLINE_MS, generateCompactFeedback, parseCoachJson } from "./coach";

const words = "um I am happy uh to celebrate our friends um together today".split(" ").map((word, index) => ({ word, startMs: index * 500, endMs: index * 500 + 200 }));
const analysis = () => analyzeRehearsal({ sections: [{ id: "one", name: "Opening", body: "I am happy to celebrate our friends together today", position: 0, targetSeconds: 10 }], words, mode: "with-script" });
beforeEach(() => { vi.stubEnv("ANTHROPIC_API_KEY", "test-key"); mocks.create.mockReset(); mocks.constructor.mockReset(); });
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("bounded compact coaching", () => {
  it("makes one small request and validates the result against actual evidence", async () => {
    const input = analysis();
    mocks.create.mockResolvedValue({ content: [{ type: "text", text: JSON.stringify({ evidenceId: input.evidence[0].id, title: "Give the phrase a beat", instruction: "Practice the phrase with a silent pause before the next thought." }) }], usage: { input_tokens: 120, output_tokens: 40 } });
    const result = await generateCompactFeedback(input);
    expect(result.feedback.origin).toBe("coach");
    expect(result.outputTokens).toBe(40);
    expect(mocks.create).toHaveBeenCalledOnce();
    expect(mocks.create.mock.calls[0][0].max_tokens).toBe(240);
    expect(mocks.constructor.mock.calls[0][0]).toMatchObject({ maxRetries: 0, timeout: COACH_DEADLINE_MS });
  });
  it("needs no model to provide a useful result when credentials are absent", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    const input = analysis();
    expect((await generateCompactFeedback(input)).feedback).toEqual(fallbackFeedback(input));
    expect(mocks.create).not.toHaveBeenCalled();
  });
  it("does not pay for an obligatory critique of a clean take", async () => {
    const input = analysis();
    input.evidence = [];
    expect((await generateCompactFeedback(input)).feedback.priority).toBeNull();
    expect(mocks.create).not.toHaveBeenCalled();
  });
  it.each(["not JSON", JSON.stringify({ evidenceId: "invented", title: "Bad", instruction: "Bad" })])("uses measured feedback on malformed or ungrounded output", async (text) => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    mocks.create.mockResolvedValue({ content: [{ type: "text", text }], usage: { input_tokens: 120, output_tokens: 40 } });
    const input = analysis();
    expect((await generateCompactFeedback(input)).feedback).toEqual(fallbackFeedback(input));
  });
  it("contains timeout/provider failure and logs no speech or credential", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    mocks.create.mockRejectedValue(new Error("secret recording content and test-key"));
    expect((await generateCompactFeedback(analysis())).feedback.origin).toBe("measurements");
    expect(JSON.stringify(warn.mock.calls)).not.toMatch(/secret|test-key/);
    expect(mocks.create).toHaveBeenCalledOnce();
  });
});

 it("accepts a fenced provider response without weakening grounded-choice validation", async () => {
   const input = analysis();
   const choice = { evidenceId: input.evidence[0].id, title: "Replace filler with silence", instruction: "Pause briefly instead of saying uh before continuing. Rehearse that transition until the silent pause feels natural." };
   mocks.create.mockResolvedValue({ content: [{ type: "text", text: "```json\n" + JSON.stringify(choice) + "\n```" }], usage: { input_tokens: 120, output_tokens: 62 } });
   expect((await generateCompactFeedback(input)).feedback.origin).toBe("coach");
   choice.evidenceId = "invented";
   mocks.create.mockResolvedValue({ content: [{ type: "text", text: "```json\n" + JSON.stringify(choice) + "\n```" }], usage: { input_tokens: 120, output_tokens: 62 } });
   expect((await generateCompactFeedback(input)).feedback.origin).toBe("measurements");
 });
 it("rejects surrounding prose, multiple fences and oversized JSON", () => {
   expect(parseCoachJson('Here is the answer: {"evidenceId":"x"}')).toBeNull();
   expect(parseCoachJson('```json\n{}\n```\n```json\n{}\n```')).toBeNull();
   expect(parseCoachJson(JSON.stringify({ text: "a".repeat(5000) }))).toBeNull();
   expect(parseCoachJson('```\n{}\n```')).toEqual({});
 });
