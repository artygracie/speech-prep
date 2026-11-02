import Link from "next/link";
import { notFound } from "next/navigation";
import { after } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getPlaybackUrl } from "@/app/app/sessions-actions";
import { buildDiff, coalesceDiff, computeMemoryCheck, type TranscriptWord } from "@/lib/alignment";
import { analyzeRehearsal } from "@/lib/rehearsal/analyze";
import { fallbackFeedback, parseRehearsalReview } from "@/lib/rehearsal/feedback";
import { parsePracticeContext, scopePracticeSections, practiceHref } from "@/lib/rehearsal/practice";
import { comparePractice, type PracticeComparison } from "@/lib/rehearsal/comparison";
import type { RehearsalReview as Review, RehearsalSection } from "@/lib/rehearsal/types";
import { RehearsalReview } from "@/components/rehearsal-review";
import { processingStatus } from "@/lib/processing-status";
import { WritingSuggestions } from "./writing-suggestions";
import { AutoRefresh } from "./auto-refresh";
import { ReportConversion } from "./report-conversion";
import { ManuscriptScript, type SuggestedEdit } from "./manuscript-script";
import { track } from "@/lib/track";
import { UpgradeCard } from "@/components/upgrade-card";
import { resolveMode, MODE_LABEL } from "@/lib/modes";
import { FREE_SESSION_LIMIT } from "@/lib/plan-limits";

export default async function SessionReportPage({ params }: { params: Promise<{ id: string; sid: string }> }) {
  const { id: speechId, sid: sessionId } = await params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) notFound();
  const { data: session } = await supabase.from("sessions")
    .select("id, speech_id, mode, status, duration_ms, audio_path, created_at, script_version_id, practice_context")
    .eq("id", sessionId).eq("user_id", user.id).maybeSingle();
  if (!session || session.speech_id !== speechId) notFound();

  const [speechResult, entitlementResult, sectionsResult, transcriptResult, reportResult, jobResult] = await Promise.all([
    supabase.from("speeches").select("title").eq("id", speechId).single(),
    supabase.from("entitlements").select("plan, free_sessions_remaining").eq("user_id", user.id).maybeSingle(),
    supabase.from("sections").select("id, position, name, target_seconds, body").eq("script_version_id", session.script_version_id).order("position"),
    supabase.from("transcripts").select("text, words").eq("session_id", sessionId).maybeSingle(),
    supabase.from("ai_reports").select("headline, summary, suggested_edits, rehearsal").eq("session_id", sessionId).maybeSingle(),
    supabase.from("session_processing_jobs").select("status, stage, analysis, last_error_code, updated_at").eq("session_id", sessionId).maybeSingle(),
  ]);
  const mode = resolveMode(session.mode);
  let context;
  let sections: RehearsalSection[];
  try {
    context = parsePracticeContext(session.practice_context);
    sections = scopePracticeSections((sectionsResult.data ?? []).map((s) => ({ id: s.id, name: s.name, body: s.body ?? "", position: s.position, targetSeconds: s.target_seconds })), context);
  } catch {
    return <div role="alert"><h1 className="text-heading">This practice scope could not be loaded</h1><p className="mt-3">Your recording is saved. Open your speech to choose a valid section.</p><Link className="btn-light mt-4" href={`/app/speeches/${speechId}`}>Back to speech</Link></div>;
  }
  const words = (Array.isArray(transcriptResult.data?.words) ? transcriptResult.data.words : []) as TranscriptWord[];
  const saved = parseRehearsalReview(reportResult.data?.rehearsal);
  const partial = parseRehearsalReview({ analysis: jobResult.data?.analysis, feedback: null });
  let review: Review | null = saved ?? partial;
  let alignmentUnavailable = false;
  // Historical reports retain their script edits but use the same concise, measured surface.
  if (!review && words.length) {
    try {
      const analysis = analyzeRehearsal({ sections, words, mode, goal: context?.goal, durationMs: session.duration_ms ?? undefined });
      review = { analysis, feedback: reportResult.data ? fallbackFeedback(analysis) : null };
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      alignmentUnavailable = true;
    }
  }
  const status = processingStatus(jobResult.data, saved ?? (reportResult.data ? review : null), session.created_at);
  if (!jobResult.data && session.status === "failed" && !reportResult.data) status.stage = "failed";
  const playbackUrl = session.audio_path ? await getPlaybackUrl(session.audio_path) : null;
  let comparison: PracticeComparison | undefined;
  if (context?.sourceSessionId && review) {
    const [{ data: source }, { data: sourceReport }] = await Promise.all([
      supabase.from("sessions").select("script_version_id, practice_context, speech_id, mode, duration_ms").eq("id", context.sourceSessionId).eq("user_id", user.id).maybeSingle(),
      supabase.from("ai_reports").select("rehearsal").eq("session_id", context.sourceSessionId).maybeSingle(),
    ]);
    let sourceReview = parseRehearsalReview(sourceReport?.rehearsal);
    if (source && source.speech_id === speechId) {
      let sourceContext = null;
      let validSourceContext = true;
      try { sourceContext = parsePracticeContext(source.practice_context); } catch { validSourceContext = false; }
      if (validSourceContext && !sourceReview && source.script_version_id === session.script_version_id) {
        const { data: sourceTranscript } = await supabase.from("transcripts").select("words").eq("session_id", context.sourceSessionId).maybeSingle();
        if (Array.isArray(sourceTranscript?.words)) {
          const allSections = (sectionsResult.data ?? []).map((s) => ({ id: s.id, name: s.name, body: s.body ?? "", position: s.position, targetSeconds: s.target_seconds }));
          try {
            const sourceAnalysis = analyzeRehearsal({ sections: scopePracticeSections(allSections, sourceContext), words: sourceTranscript.words as TranscriptWord[], mode: resolveMode(source.mode), goal: sourceContext?.goal, durationMs: source.duration_ms ?? undefined });
            sourceReview = { analysis: sourceAnalysis, feedback: fallbackFeedback(sourceAnalysis) };
          } catch { /* no invented comparison for an unresolvable scope */ }
        }
      }
      if (validSourceContext && sourceReview) comparison = comparePractice(
        { scriptVersionId: source.script_version_id, context: sourceContext, analysis: sourceReview.analysis, priorityEvidenceId: sourceReview.feedback?.priority?.evidenceId },
        { scriptVersionId: session.script_version_id, context, analysis: review.analysis },
      );
    }
    comparison ??= { status: "unavailable", title: "A fresh comparison", detail: "The earlier take does not have enough matching evidence to compare this focus." };
  }
  const priority = review?.feedback?.priority ?? (review ? fallbackFeedback(review.analysis).priority : null);
  const evidence = review?.analysis.evidence.find((e) => e.id === priority?.evidenceId);
  const retryHref = practiceHref({ speechId, sourceSessionId: sessionId, sectionId: evidence?.sectionId, mode, goal: priority?.goal ?? context?.goal ?? (mode === "freestyle" ? "memory" : "delivery") });
  let diff: ReturnType<typeof coalesceDiff> = [];
  let memory: ReturnType<typeof computeMemoryCheck> = [];
  if (words.length && !alignmentUnavailable) {
    try {
      diff = coalesceDiff(buildDiff(sections, words));
      memory = computeMemoryCheck(sections, diff);
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      alignmentUnavailable = true;
    }
  }
  const edits = (Array.isArray(reportResult.data?.suggested_edits) ? reportResult.data.suggested_edits : []) as unknown as SuggestedEdit[];
  const scopedEdits = edits.filter((edit) => {
    const section = sections.find((s) => s.id === edit.section_id);
    if (!section) return false;
    if (edit.kind === "rephrase" && !edit.id.startsWith("writing-") && mode === "freestyle" && (memory.find((row) => row.sectionId === section.id)?.recall ?? 0) < 0.8) return false;
    return !edit.before || section.body.toLowerCase().includes(edit.before.toLowerCase());
  });
  const details = words.length && !alignmentUnavailable ? <>{status.stage === "complete" && <WritingSuggestions sessionId={sessionId} speechId={speechId} hasSuggestions={scopedEdits.length > 0} />}<ManuscriptScript speechId={speechId} sessionId={sessionId} mode={mode}
    sections={sections.map((section) => {
      const measured = review?.analysis.sections.find((s) => s.sectionId === section.id);
      const recalled = memory.find((row) => row.sectionId === section.id);
      return { id: section.id, name: section.name, body: section.body,
        pacing: measured ? { actualSeconds: measured.durationMs / 1000, targetSeconds: section.targetSeconds, deltaSeconds: measured.durationMs / 1000 - section.targetSeconds } : undefined,
        memoryBand: recalled?.band, recallPct: recalled?.recall, spokenSnippet: null, hadLongPause: false };
    })} suggestedEdits={scopedEdits} diffRows={diff} /></> : undefined;
  if (status.stage === "complete") after(() => track("report_viewed", { speech_id: speechId, session_id: sessionId, mode }, { userId: user.id }));

  return <div style={{ paddingBottom: 128, maxWidth: 960 }}>
    <Link href={`/app/speeches/${speechId}`} className="text-body-sm" style={{ color: "var(--color-muted-ash)" }}>← Back to {speechResult.data?.title ?? "your speech"}</Link>
    <h1 className="text-heading-lg mt-4">Your rehearsal</h1>
    <p className="text-body-sm mt-3" style={{ color: "var(--color-muted-ash)" }}>{MODE_LABEL[mode]} · {context?.sectionIds.length ? "Section practice" : "Full speech"}</p>
    {alignmentUnavailable && <div role="status" className="card-bordered mt-6" style={{ padding: 20 }}>
      <p className="text-body-sm">This script and recording are too long to compare safely. Your recording is still saved. Practice a shorter section for detailed script and recall feedback.</p>
      <Link href={`/app/speeches/${speechId}`} className="btn-light mt-3">Choose a shorter section</Link>
    </div>}
    {!(alignmentUnavailable && !review) && <AutoRefresh sessionId={sessionId} stage={status.stage} metricsReady={!!review} retryable={status.retryable} errorCode={status.errorCode} />}
    {review ? <div className="mt-8"><RehearsalReview review={review} audioUrl={playbackUrl ?? undefined} practiceHref={retryHref} comparison={comparison} pending={status.stage !== "complete" && status.stage !== "failed"} details={details} /></div>
      : playbackUrl ? <div className="mt-6"><p className="text-body-sm mb-3">{alignmentUnavailable ? "Listen to your saved rehearsal." : "Listen while we prepare your feedback."}</p><audio controls src={playbackUrl} preload="metadata" aria-label="Your saved rehearsal" style={{ width: "100%" }} /></div> : null}
    {status.stage === "complete" && <ReportConversion sessionId={sessionId} />}
    {status.stage === "complete" && (entitlementResult.data?.plan ?? "free") === "free" && <div className="mt-12"><UpgradeCard freeSessionsRemaining={entitlementResult.data?.free_sessions_remaining ?? FREE_SESSION_LIMIT} speechId={speechId} context="post-session" /></div>}
  </div>;
}
