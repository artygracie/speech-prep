import { describe, expect, it } from "vitest";
import { parseWritingEdits } from "./writing";
const sections = [{ id: "one", body: "I wanted to say thank you for joining us today." }];
const edit = { section_id: "one", before: "I wanted to say thank you", after: "Thank you", reason: "Start with the thanks directly." };
describe("writing suggestions", () => {
  it("projects only reviewed rewrite fields and stable server-owned IDs", () => {
    expect(parseWritingEdits([{ ...edit, kind: "adopt", id: "injected" }], sections)).toEqual([{ ...edit, kind: "rephrase", id: "writing-1", provenance: "coach" }]);
  });
  it.each([{ ...edit, section_id: "foreign" }, { ...edit, before: "invented anchor" }, { ...edit, after: "" }, { ...edit, reason: "x".repeat(241) }])("rejects unverifiable or unbounded edits", (invalid) => {
    expect(parseWritingEdits([invalid], sections)).toBeNull();
  });
  it("rejects ambiguous anchors", () => { expect(parseWritingEdits([{ ...edit, before: "thank you" }], [{ id: "one", body: "thank you and thank you" }])).toBeNull(); });
  it("rejects overlapping edits and too many suggestions", () => {
    expect(parseWritingEdits([edit, { ...edit, before: "say thank you" }], sections)).toBeNull();
    expect(parseWritingEdits([edit, edit, edit, edit], sections)).toBeNull();
  });
  it("accepts no changes without inventing a rewrite", () => { expect(parseWritingEdits([], sections)).toEqual([]); });
});
