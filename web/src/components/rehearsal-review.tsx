"use client";

import Link from "next/link";
import { trackReviewEvent, type ReviewSource } from "@/lib/rehearsal-events";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { fallbackFeedback } from "@/lib/rehearsal/feedback";
import type { PracticeComparison } from "@/lib/rehearsal/comparison";
import type { RehearsalEvidence, RehearsalReview as Review } from "@/lib/rehearsal/types";
import styles from "./rehearsal-review.module.css";

export function formatTime(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

export type RehearsalReviewProps = {
  review: Review;
  analyticsSource?: ReviewSource;
  audioUrl?: string;
  practiceHref?: string;
  onPractice?: (evidence?: RehearsalEvidence) => void;
  comparison?: PracticeComparison;
  pending?: boolean;
  details?: ReactNode;
};

/** The same evidence-led review is used for a first demo and a saved rehearsal. */
export function RehearsalReview({ review, audioUrl, practiceHref, onPractice, comparison, pending = false, details, analyticsSource = "saved" }: RehearsalReviewProps) {
  const { analysis } = review;
  const feedback = review.feedback ?? fallbackFeedback(analysis);
  const evidence = analysis.evidence.find((item) => item.id === feedback.priority?.evidenceId);
  const audioRef = useRef<HTMLAudioElement>(null);
  const audioId = useId();
  const rangeEnd = useRef<number | null>(null);
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const [playbackDurationMs, setPlaybackDurationMs] = useState<number | null>(null);

  const viewed = useRef({ first: false, final: false });
  useEffect(() => {
    if (!viewed.current.first) { viewed.current.first = true; trackReviewEvent("rehearsal_first_result", analyticsSource); }
    if (review.feedback && !pending && !viewed.current.final) { viewed.current.final = true; trackReviewEvent("rehearsal_final_result", analyticsSource); }
  }, [analyticsSource, pending, review.feedback]);
  const trackPractice = () => trackReviewEvent("rehearsal_practice_click", analyticsSource, evidence?.kind);

  async function hear(item: RehearsalEvidence) {
    const audio = audioRef.current;
    if (!audio) return;
    setPlaybackError(null);
    const max = Number.isFinite(audio.duration) ? audio.duration : analysis.durationMs / 1000;
    audio.currentTime = Math.max(0, Math.min(item.startMs / 1000, max));
    rangeEnd.current = Math.min(item.endMs / 1000, max);
    try { await audio.play(); trackReviewEvent("rehearsal_evidence_play", analyticsSource, item.kind); }
    catch { setPlaybackError("Playback could not start. Use the recording controls to try again."); }
  }

  const practiceLabel = evidence?.sectionId ? "Practice this section" : "Rehearse again";
  const practiceAction = pending && (practiceHref || onPractice)
    ? <button className="btn-primary" type="button" disabled>{practiceLabel} <span aria-hidden="true">↗</span></button>
    : practiceHref
    ? <Link className="btn-primary" href={practiceHref} onClick={trackPractice}>{practiceLabel} <span aria-hidden="true">↗</span></Link>
    : onPractice ? <button className="btn-primary" type="button" disabled={pending} onClick={() => { trackPractice(); onPractice(evidence); }}>{practiceLabel} <span aria-hidden="true">↗</span></button> : null;

  return (
    <div className={styles.review}>
      <div>
        <p className={styles.eyebrow}>{pending ? "Your first feedback" : "Your next rehearsal"}</p>
        <h2 className={styles.verdict}>{feedback.verdict}</h2>
        <p className={styles.strength}>{feedback.strength}</p>
      </div>
      {pending && <p className={styles.progress} role="status">Your measurements are ready. Finishing the coaching note…</p>}

      {feedback.priority && evidence ? (
        <section className={styles.focus} aria-label="One thing to practice">
          <div className={styles.focusHeading}><span className={styles.dot} /><span>One thing to practice</span></div>
          <p className={styles.instruction}>{feedback.priority.instruction}</p>
          {evidence.quote && <blockquote className={styles.quote}>“{evidence.quote}”</blockquote>}
          <div className={styles.actions}>
            {audioUrl && <button className="btn-light" type="button" onClick={() => void hear(evidence)} aria-label={`Hear this moment at ${formatTime(evidence.startMs)}`}><span aria-hidden="true">▶</span> Hear {formatTime(evidence.startMs)}</button>}
            {practiceAction}
          </div>
        </section>
      ) : <div className={styles.actions}>{practiceAction}</div>}

      <dl className={styles.measurements}>
        <div><dt>Time</dt><dd>{formatTime(playbackDurationMs ?? analysis.durationMs)}<span> / {formatTime(analysis.targetDurationMs)} target</span></dd></div>
        <div><dt>Pace</dt><dd>{analysis.paceWpm == null ? "—" : Math.round(analysis.paceWpm)}<span> words/min</span></dd></div>
        <div><dt>Hesitations</dt><dd>{analysis.fillerCount}<span> detected</span></dd></div>
      </dl>

      {comparison && <section className={styles.comparison} aria-label="Compared with your last attempt">
        <p className={styles.eyebrow}>Compared with your last attempt</p>
        <h3>{comparison.title}</h3>
        {comparison.status === "comparable" && <p className={styles.delta}><span>{comparison.before}</span><span aria-hidden="true"> → </span><strong>{comparison.after}</strong> <small>{comparison.unit}</small></p>}
        <p>{comparison.detail}</p>
      </section>}

      {audioUrl && <div className={styles.playback}>
        <label htmlFor={audioId} className={styles.eyebrow}>{analyticsSource === "sample" ? "Example recording" : "Your recording"}</label>
        <audio id={audioId} ref={audioRef} controls src={audioUrl} preload="metadata" aria-label="Rehearsal recording"
          onLoadedMetadata={(event) => { const duration = event.currentTarget.duration; if (Number.isFinite(duration)) setPlaybackDurationMs(duration * 1000); }}
          onPlay={() => setPlaybackError(null)}
          onError={() => setPlaybackError("This recording could not load. Refresh the page to get a fresh playback link.")}
          onTimeUpdate={() => {
            const audio = audioRef.current;
            if (audio && rangeEnd.current != null && audio.currentTime >= rangeEnd.current) { audio.pause(); rangeEnd.current = null; }
          }}
          onSeeking={() => { if (audioRef.current && rangeEnd.current != null && audioRef.current.currentTime > rangeEnd.current) rangeEnd.current = null; }}
        />
        {playbackError && <p role="alert" className={styles.error}>{playbackError}</p>}
      </div>}

      <details className={styles.details}>
        <summary>Explore the moments and transcript</summary>
        <div className={styles.detailBody}>
          <p className={styles.note}>Hesitation sounds are part of natural speech. Listen for whether they interrupt the thought. Vocal measurements describe the recording, not your confidence or personality.</p>
          {analysis.audioStatus !== "available" && <p className={styles.note}>Vocal analysis {analysis.audioStatus === "pending" ? "is still processing" : "is unavailable or inconclusive for this take"}. Timing and transcript feedback are still available.</p>}
          {analysis.evidence.slice(0, 24).map((item) => <div className={styles.moment} key={item.id}>
            <div><h3>{item.label}</h3><p>{item.detail}</p></div>
            {audioUrl && <button type="button" className="btn-ghost" aria-label={`Play ${item.label} at ${formatTime(item.startMs)}`} onClick={() => void hear(item)}>{formatTime(item.startMs)} <span aria-hidden="true">▶</span></button>}
          </div>)}
          {analysis.evidence.length > 24 && <p className={styles.note}>Showing the first 24 moments. All detected hesitation sounds are included in the total.</p>}
          <h3>What we heard</h3>
          <p className={styles.transcript}>{analysis.transcript || "No clear speech was transcribed."}</p>
          {details}
        </div>
      </details>
    </div>
  );
}
