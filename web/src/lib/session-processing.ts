import "server-only";
import * as Sentry from "@sentry/nextjs";
import { computeSectionMetrics, countPauses, TRANSCRIPT_PAUSE_MIN_GAP_MS } from "@/lib/alignment";
import { transcribeBuffer, DeepgramUnavailableError } from "@/lib/deepgram";
import { resolveMode } from "@/lib/modes";
import { createAdminClient } from "@/lib/supabase/admin";
import { analyzeRehearsal } from "@/lib/rehearsal/analyze";
import { generateCompactFeedback } from "@/lib/rehearsal/coach";
import { parsePracticeContext, scopePracticeSections } from "@/lib/rehearsal/practice";
import { parseAudioDelivery, audioEvidenceForRehearsal } from "@/lib/rehearsal/audio-evidence";
import { parseRehearsalReview } from "@/lib/rehearsal/feedback";
import { asJson, claimRehearsal, MAX_RECORDING_BYTES, type ProcessingJob } from "@/lib/processing-jobs";

class ProcessingFailure extends Error {
  constructor(readonly code: string, readonly retryable = true) { super(code); }
}

/** One fenced attempt. A persisted checkpoint survives process termination. */
export async function processRehearsal(sessionId?: string): Promise<boolean> {
  const job = await claimRehearsal(sessionId);
  if (!job?.lease_token) return false;
  const admin = createAdminClient();
  const started = performance.now();
  const queueMs = Math.max(0, Date.now() - Date.parse(job.available_at));
  console.info("[rehearsal] claimed", { sessionId: job.session_id, attempt: job.attempt_count, stage: job.stage, queueMs });
  let stage = job.stage;
  try {
    let analysis = parseRehearsalReview({ analysis: job.analysis, feedback: null })?.analysis ?? null;
    if (job.stage === "transcription") {
      const { data: session, error } = await admin.from("sessions")
        .select("id,user_id,script_version_id,audio_path,audio_mime,audio_bytes,duration_ms,mode,practice_context,audio_analysis")
        .eq("id", job.session_id).single();
      if (error || !session) throw new ProcessingFailure("recording_missing", false);
      if (!session.audio_path?.startsWith(`${session.user_id}/${session.id}.`)) {
        throw new ProcessingFailure("invalid_recording_path", false);
      }
      const { data: rows, error: sectionError } = await admin.from("sections")
        .select("id,name,body,target_seconds,position").eq("script_version_id", session.script_version_id)
        .order("position");
      if (sectionError) throw new ProcessingFailure("database_unavailable");
      let context;
      let sections;
      try {
        context = parsePracticeContext(session.practice_context);
        sections = scopePracticeSections((rows ?? []).map((row) => ({
          id: row.id, name: row.name, body: row.body ?? "", targetSeconds: row.target_seconds, position: row.position,
        })), context);
      } catch { throw new ProcessingFailure("invalid_practice_scope", false); }
      if (!sections.length) throw new ProcessingFailure("script_missing", false);
      const { data: signed, error: signedError } = await admin.storage.from("recordings")
        .createSignedUrl(session.audio_path, 120);
      if (signedError || !signed) throw new ProcessingFailure("recording_unavailable");
      const download = await fetch(signed.signedUrl, { signal: AbortSignal.timeout(15_000) });
      if (!download.ok) throw new ProcessingFailure("recording_unavailable");
      const length = Number(download.headers.get("content-length"));
      if (length > MAX_RECORDING_BYTES) throw new ProcessingFailure("recording_too_large", false);
      const audio = await download.arrayBuffer();
      if (!audio.byteLength || audio.byteLength > MAX_RECORDING_BYTES || audio.byteLength !== session.audio_bytes) {
        throw new ProcessingFailure("recording_size_mismatch", false);
      }
      const transcribeStart = performance.now();
      const transcript = await transcribeBuffer(audio, session.audio_mime ?? "audio/webm", { timeoutMs: 40_000 });
      logStage(job, "transcription", performance.now() - transcribeStart);
      if (!transcript.words.length) throw new ProcessingFailure("no_speech", false);
      const input = { sections, words: transcript.words, mode: resolveMode(session.mode),
        goal: context?.goal ?? (session.mode === "freestyle" ? "memory" : "delivery") as "memory" | "delivery",
        durationMs: session.duration_ms ?? undefined };
      const baseAnalysis = analyzeRehearsal(input);
      const acoustic = audioEvidenceForRehearsal(
        parseAudioDelivery(session.audio_analysis, session.duration_ms ?? undefined), transcript.words, baseAnalysis.sections,
      );
      analysis = { ...baseAnalysis, evidence: [...baseAnalysis.evidence, ...acoustic.evidence], audioStatus: acoustic.status };
      const metrics = computeSectionMetrics(sections, transcript.words);
      const { data: saved, error: checkpointError } = await admin.rpc("checkpoint_rehearsal", {
        p_session_id: job.session_id, p_lease_token: job.lease_token,
        p_transcript: asJson({ ...transcript, fillerCount: analysis.fillerCount,
          pauseCount: countPauses(transcript.words, TRANSCRIPT_PAUSE_MIN_GAP_MS) }),
        p_metrics: asJson(metrics), p_analysis: asJson(analysis),
      });
      if (checkpointError) throw new ProcessingFailure("checkpoint_unavailable");
      if (!saved) return true; // Lease was reclaimed; the new worker owns further writes.
      stage = "coaching";
      logStage(job, "metrics_ready", performance.now() - started);
    }
    if (!analysis) throw new ProcessingFailure("analysis_missing", false);
    const coachStart = performance.now();
    const result = await generateCompactFeedback(analysis);
    const { data: complete, error } = await admin.rpc("complete_rehearsal", {
      p_session_id: job.session_id, p_lease_token: job.lease_token,
      p_feedback: asJson(result.feedback), p_model: result.model,
      p_input_tokens: result.inputTokens, p_output_tokens: result.outputTokens,
    });
    if (error) throw new ProcessingFailure("report_delivery_unavailable");
    if (complete) {
      logStage(job, "coaching", performance.now() - coachStart, {
        inputTokens: result.inputTokens, outputTokens: result.outputTokens, model: result.model,
        totalMs: Math.round(performance.now() - started),
      });
    }
  } catch (error) {
    const failure = error instanceof ProcessingFailure ? error
      : error instanceof RangeError && error.message.includes("too large to compare safely") ? new ProcessingFailure("alignment_too_large", false)
      : error instanceof DeepgramUnavailableError ? new ProcessingFailure("transcription_unavailable")
      : new ProcessingFailure(stage === "coaching" ? "coaching_unavailable" : "transcription_unavailable");
    console.error("[rehearsal] stage failed", { sessionId: job.session_id, stage, attempt: job.attempt_count, code: failure.code });
    Sentry.captureException(new Error(failure.code), { tags: { pipeline: "rehearsal", stage }, extra: { sessionId: job.session_id } });
    const { error: failError } = await admin.rpc("fail_rehearsal", {
      p_session_id: job.session_id, p_lease_token: job.lease_token,
      p_error_code: failure.code, p_retryable: failure.retryable,
    });
    if (failError) {
      // Lease expiration remains the durable recovery path if even this write fails.
      console.error("[rehearsal] failure checkpoint unavailable", { sessionId: job.session_id, code: failError.code });
    }
  }
  return true;
}

function logStage(job: ProcessingJob, stage: string, elapsedMs: number, extra: Record<string, unknown> = {}) {
  console.info("[rehearsal] stage", { sessionId: job.session_id, stage, attempt: job.attempt_count,
    elapsedMs: Math.round(elapsedMs), ...extra });
}

/** Bounded concurrency avoids a recovery burst becoming an unbounded vendor bill. */
export async function drainRehearsals(): Promise<void> {
  await Promise.all([processRehearsal(), processRehearsal(), processRehearsal()]);
}
