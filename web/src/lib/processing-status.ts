import { parseRehearsalReview } from "@/lib/rehearsal/feedback";
import type { RehearsalReview } from "@/lib/rehearsal/types";

export type ProcessingStatus = {
  stage: "queued" | "transcribing" | "coaching" | "complete" | "failed";
  review: RehearsalReview | null;
  retryable: boolean;
  errorCode: string | null;
  updatedAt: string;
};

export function processingStatus(
  job: { status: string; stage: string; analysis: unknown; last_error_code: string | null; updated_at: string } | null,
  review: RehearsalReview | null,
  fallbackUpdatedAt: string,
): ProcessingStatus {
  return {
    stage: review?.feedback ? "complete" : job?.status === "failed" ? "failed"
      : job?.stage === "coaching" ? "coaching" : job?.status === "running" ? "transcribing" : "queued",
    review: review ?? parseRehearsalReview({ analysis: job?.analysis, feedback: null }),
    retryable: job?.status === "failed" && !["alignment_too_large", "no_speech", "invalid_practice_scope", "script_missing", "invalid_recording_path", "recording_size_mismatch", "recording_too_large", "recording_missing"].includes(job.last_error_code ?? ""),
    errorCode: job?.last_error_code ?? null,
    updatedAt: job?.updated_at ?? fallbackUpdatedAt,
  };
}

/** Public, fixed copy only; never render provider or database error messages. */
export function processingFailureMessage(code: string | null): string {
  if (code === "alignment_too_large") return "This script and recording are too long to compare safely. Your recording is saved. Practice a shorter section to get feedback.";
  if (code === "no_speech") return "We could not hear clear speech. Your recording is saved. Check your microphone and record a new take.";
  if (code === "invalid_practice_scope" || code === "script_missing") return "The practice passage could not be found. Open your speech and choose a section for a new take.";
  return "We could not finish the feedback. Your recording and any available measurements are still here.";
}
