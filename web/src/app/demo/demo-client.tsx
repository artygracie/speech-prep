"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { RehearsalReview, formatTime } from "@/components/rehearsal-review";
import { analyzeRecording, normalizeCaptureSettings } from "@/lib/rehearsal/analyze-recording";
import type { AudioCaptureSettings } from "@/lib/rehearsal/audio-delivery";
import { readReviewStream } from "@/lib/rehearsal/stream";
import { comparePractice } from "@/lib/rehearsal/comparison";
import type { PracticeGoal, RehearsalReview as Review } from "@/lib/rehearsal/types";
import { SAMPLE_SECTIONS, SAMPLE_TITLE } from "@/lib/demo-sample";
import { MAX_AUDIO_SECONDS, MIN_AUDIO_BYTES } from "@/lib/demo-config";
import { exampleReview } from "@/lib/rehearsal/demo-example";
import { trackReviewEvent } from "@/lib/rehearsal-events";
import styles from "./demo-client.module.css";

type Phase = "ready" | "starting" | "recording" | "processing" | "done";
type SavedRecording = { blob: Blob; capture: AudioCaptureSettings };

function anonId(): string {
  try {
    const key = "sp_anon_id";
    const existing = localStorage.getItem(key);
    if (existing) return existing;
    const id = crypto.randomUUID(); localStorage.setItem(key, id); return id;
  } catch { return ""; }
}
function beacon(name: string) {
  void fetch("/api/t", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name, anon_id: anonId() }), keepalive: true }).catch(() => undefined);
}
function mimeType(): string | undefined {
  return ["audio/webm;codecs=opus", "audio/mp4", "audio/webm", "audio/ogg"].find((mime) => MediaRecorder.isTypeSupported(mime));
}

export function DemoClient({ variant = "page" }: { variant?: "page" | "frame" } = {}) {
  const [view, setView] = useState<"example" | "voice">("example");
  const [phase, setPhase] = useState<Phase>("ready");
  const [elapsed, setElapsed] = useState(0);
  const [review, setReview] = useState<Review | null>(null);
  const [previous, setPrevious] = useState<Review | null>(null);
  const [goal, setGoal] = useState<PracticeGoal>("delivery");
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [hasRecording, setHasRecording] = useState(false);
  const recorder = useRef<MediaRecorder | null>(null);
  const media = useRef<MediaStream | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const request = useRef<AbortController | null>(null);
  const saved = useRef<SavedRecording | null>(null);
  const objectUrl = useRef<string | null>(null);
  const mounted = useRef(true);

  function stopTracks() {
    media.current?.getTracks().forEach((track) => track.stop()); media.current = null;
    if (timer.current) clearInterval(timer.current); timer.current = null;
  }
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false; request.current?.abort();
      if (recorder.current) { recorder.current.onstop = null; if (recorder.current.state !== "inactive") recorder.current.stop(); }
      media.current?.getTracks().forEach((track) => track.stop());
      if (timer.current) clearInterval(timer.current);
      if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
    };
  }, []);

  async function processRecording(recording: SavedRecording, focus: PracticeGoal) {
    request.current?.abort();
    const controller = new AbortController(); request.current = controller;
    setPhase("processing"); setError(null);
    try {
      // Short, bounded optional enrichment. Playback is available throughout.
      const audio = await analyzeRecording(recording.blob, recording.capture, { timeoutMs: 1800, signal: controller.signal });
      if (controller.signal.aborted) return;
      const form = new FormData();
      form.set("audio", recording.blob, "rehearsal"); form.set("audio_analysis", JSON.stringify(audio));
      form.set("anon_id", anonId()); form.set("goal", focus);
      const response = await fetch("/api/demo/report", { method: "POST", body: form, signal: controller.signal });
      if (!response.ok) { const data = await response.json(); throw new Error(typeof data.message === "string" ? data.message : "Processing is unavailable. Please try again."); }
      if (!response.body) throw new Error("The feedback connection could not open. Try processing this recording again.");
      await readReviewStream(response.body, (event) => {
        if (!mounted.current || controller.signal.aborted) return;
        if (event.type === "error") { setError(event.message); setPhase("done"); }
        else { setReview(event.review); if (event.type === "complete") setPhase("done"); }
      });
    } catch (cause) {
      if (!mounted.current || controller.signal.aborted) return;
      setError(cause instanceof Error ? cause.message : "Processing could not finish. Your recording is still here."); setPhase("done");
    }
  }

  async function startRecording(focus: PracticeGoal = goal) {
    if (["starting", "recording", "processing"].includes(phase)) return;
    setPhase("starting"); setError(null); setView("voice"); setGoal(focus);
    try {
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") throw new Error("This browser cannot record audio. Try a recent Safari, Chrome, or Firefox browser.");
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { autoGainControl: false, echoCancellation: true, noiseSuppression: true } });
      if (!mounted.current) { stream.getTracks().forEach((track) => track.stop()); return; }
      media.current = stream;
      const capture = normalizeCaptureSettings(stream.getAudioTracks()[0]?.getSettings() ?? {});
      const mime = mimeType();
      const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      recorder.current = rec;
      const chunks: Blob[] = [];
      rec.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
      rec.onerror = () => { stopTracks(); setError("Recording was interrupted. Please try again."); setPhase("ready"); };
      rec.onstop = () => {
        stopTracks();
        if (!mounted.current) return;
        const blob = new Blob(chunks, { type: rec.mimeType || mime || "audio/webm" });
        if (blob.size < MIN_AUDIO_BYTES) { setError("We did not capture enough audio. Check your microphone and read the passage again."); setPhase("ready"); return; }
        if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
        const url = URL.createObjectURL(blob); objectUrl.current = url; setAudioUrl(url);
        saved.current = { blob, capture }; setHasRecording(true);
        void processRecording(saved.current, focus);
      };
      if (review) setPrevious(review);
      rec.start(250);
      saved.current = null; setHasRecording(false);
      if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
      objectUrl.current = null;
      setReview(null); setAudioUrl(null); setElapsed(0);
      setPhase("recording"); beacon("demo_started");
      const started = performance.now();
      timer.current = setInterval(() => {
        const seconds = (performance.now() - started) / 1000;
        setElapsed(seconds);
        if (seconds >= MAX_AUDIO_SECONDS && rec.state === "recording") rec.stop();
      }, 250);
    } catch (cause) {
      stopTracks(); setPhase("ready");
      setError(cause instanceof DOMException && cause.name === "NotAllowedError" ? "Microphone access is off. Allow it in your browser, then try again. The example works without a microphone." : cause instanceof Error ? cause.message : "We could not start the microphone. Please try again.");
    }
  }
  function stopRecording() { if (recorder.current?.state === "recording") recorder.current.stop(); }
  const busy = ["starting", "recording", "processing"].includes(phase);
  const comparison = previous && review ? comparePractice(
    { scriptVersionId: "demo-v2", context: null, analysis: previous.analysis, priorityEvidenceId: previous.feedback?.priority?.evidenceId },
    { scriptVersionId: "demo-v2", context: { version: 1, sectionIds: [], goal, sourceSessionId: null }, analysis: review.analysis },
  ) : undefined;

  return (
    <section className={`${styles.demo} ${variant === "frame" ? styles.framed : ""}`} aria-label="Try a SpeechPrep rehearsal">
      <div className={styles.toolbar}>
        <span className={styles.title}>{SAMPLE_TITLE}</span>
        <div className={styles.switch} role="group" aria-label="Demo options">
          <button type="button" aria-pressed={view === "example"} disabled={busy} onClick={() => setView("example")}>See an example</button>
          <button type="button" aria-pressed={view === "voice"} disabled={busy} onClick={() => setView("voice")}>Try your voice</button>
        </div>
      </div>
      <div className={styles.body}>
        {view === "example" ? <>
          <p className={styles.context}>A pre-analyzed example with a computer-generated voice. Hear the moment, then try the same short passage yourself.</p>
          <RehearsalReview key="sample" analyticsSource="sample" review={exampleReview} audioUrl="/demo/example.mp3" onPractice={() => { setView("voice"); setGoal("fillers"); }} />
        </> : <>
          {!review && <>
            <p className={styles.kicker}>Your voice · about 25 seconds</p>
            <h2 className={styles.heading}>{phase === "recording" ? "Give the story room." : hasRecording ? "Your take is captured." : "Read this part aloud."}</h2>
            <p className={styles.context}>{hasRecording ? "Your recording stays here while we prepare your feedback." : "A small story from a best man’s toast. Read it naturally, with room for the joke."}</p>
            {!hasRecording && <div className={styles.script}>{SAMPLE_SECTIONS.map((section) => <p key={section.name}>{section.body}</p>)}</div>}
          </>}
          {phase === "recording" ? <div className={styles.recording}>
            <span role="status"><i /> Recording <span className="num">{formatTime(elapsed * 1000)}</span></span>
            <button type="button" className="btn-primary" onClick={stopRecording}>Stop and hear how it went</button>
          </div> : phase === "starting" ? <p role="status" className={styles.context}>Opening your microphone…</p>
          : !review && !hasRecording && phase !== "processing" && <button type="button" className="btn-primary" onClick={() => void startRecording()}>Start reading <span aria-hidden="true">↗</span></button>}
          {phase === "processing" && !review && <div className={styles.captured} role="status"><strong>Finding your timing and the words you said…</strong><p>You can listen while the feedback arrives.</p></div>}
          {!review && audioUrl && <audio controls src={audioUrl} aria-label="Your captured recording" className={styles.audio} />}
          {review && <RehearsalReview key={audioUrl} analyticsSource="demo" review={review} audioUrl={audioUrl ?? undefined} comparison={comparison} pending={phase === "processing"} onPractice={() => void startRecording(review.feedback?.priority?.goal ?? goal)} />}
          {error && <div role="alert" className={styles.error}><p>{error}</p>{hasRecording && !busy && <button type="button" className="btn-light" onClick={() => { trackReviewEvent("demo_retry", "demo"); void processRecording(saved.current!, goal); }}>Process this recording again</button>}</div>}
          {!review && hasRecording && !busy && <button type="button" className="btn-ghost mt-4" onClick={() => void startRecording()}>Record another take</button>}
          {review && phase === "done" && <div className={styles.conversion}><span>Ready to practice your own words?</span><Link href="/login" className="btn-primary" onClick={() => beacon("demo_signup")}>Use my speech <span aria-hidden="true">↗</span></Link></div>}
        </>}
      </div>
    </section>
  );
}
