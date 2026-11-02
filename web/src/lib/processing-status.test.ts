import { expect, it } from "vitest";
import { processingStatus, processingFailureMessage } from "./processing-status";
it("oversized alignment is terminal and explains a smaller next practice", () => {
  const status = processingStatus({ status: "failed", stage: "transcription", analysis: null, last_error_code: "alignment_too_large", updated_at: "now" }, null, "now");
  expect(status.retryable).toBe(false);
  expect(status.stage).toBe("failed");
  expect(processingFailureMessage(status.errorCode)).toContain("Practice a shorter section");
});
