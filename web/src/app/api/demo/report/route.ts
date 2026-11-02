// Ephemeral demo: measured feedback streams before the concise coaching note.
import { after } from "next/server";
import { analyzeRehearsal } from "@/lib/rehearsal/analyze";
import { generateCompactFeedback } from "@/lib/rehearsal/coach";
import { parseAudioDelivery, audioEvidenceForRehearsal } from "@/lib/rehearsal/audio-evidence";
import { encodeReviewEvent, type ReviewEvent } from "@/lib/rehearsal/stream";
import { transcribeBuffer } from "@/lib/deepgram";
import { MAX_AUDIO_BYTES, MAX_AUDIO_SECONDS } from "@/lib/demo-config";
import { reserveDemoUsage } from "@/lib/demo-limits";
import { SAMPLE_SECTIONS } from "@/lib/demo-sample";
import { track } from "@/lib/track";
import type { PracticeGoal } from "@/lib/rehearsal/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
const MIME = new Set(["audio/webm", "audio/ogg", "audio/mp4", "audio/mpeg", "audio/wav", "audio/x-wav"]);
const goals: PracticeGoal[] = ["delivery", "memory", "pace", "fillers", "pause", "vocal-variety"];

export async function POST(req: Request): Promise<Response> {
  const length = Number(req.headers.get("content-length") ?? 0);
  if (length > MAX_AUDIO_BYTES + 200_000) return Response.json({ message: "That recording is too large." }, { status: 413 });
  if (req.signal.aborted) return new Response(null, { status: 499 });
  // Content-Length is optional/untrusted. Bound actual bytes before multipart parsing.
  let form: FormData;
  try {
    if (!req.body) throw new Error("missing_body");
    const reader = req.body.getReader();
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    let bytes = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (req.signal.aborted) { await reader.cancel(); return new Response(null, { status: 499 }); }
        if (done) break;
        bytes += value.byteLength;
        if (bytes > MAX_AUDIO_BYTES + 200_000) {
          await reader.cancel();
          return Response.json({ message: "That recording is too large." }, { status: 413 });
        }
        chunks.push(new Uint8Array(value));
      }
    } finally { reader.releaseLock(); }
    form = await new Response(new Blob(chunks), { headers: { "Content-Type": req.headers.get("content-type") ?? "" } }).formData();
  } catch { return Response.json({ message: "The recording could not be read." }, { status: 400 }); }
  const audio = form.get("audio");
  if (!(audio instanceof Blob) || !audio.size) return Response.json({ message: "No recording was attached." }, { status: 400 });
  if (audio.size > MAX_AUDIO_BYTES) return Response.json({ message: "That recording is too large." }, { status: 413 });
  const mime = audio.type.split(";")[0].trim();
  if (!MIME.has(mime)) return Response.json({ message: "This recording format is not supported." }, { status: 415 });
  if (req.signal.aborted) return new Response(null, { status: 499 });
  const allowance = await reserveDemoUsage(req);
  if (allowance !== "allowed") return Response.json({ message: allowance === "limited" ? "The demo has reached its limit. Please try again later." : "The demo is temporarily unavailable. Please try again shortly." }, { status: allowance === "limited" ? 429 : 503 });
  const anonId = String(form.get("anon_id") ?? "").slice(0, 100) || null;
  const rawGoal = String(form.get("goal") ?? "delivery");
  const goal = goals.includes(rawGoal as PracticeGoal) ? rawGoal as PracticeGoal : "delivery";
  let rawAudio: unknown = null;
  try { const raw = form.get("audio_analysis"); if (typeof raw === "string" && raw.length <= 100_000) rawAudio = JSON.parse(raw); } catch { /* Optional audio evidence may be unavailable. */ }
  const inputAudio = parseAudioDelivery(rawAudio);
  const buffer = await audio.arrayBuffer();
  const started = performance.now();
  let cancelled: boolean = req.signal.aborted;
  const abort = () => { cancelled = true; };
  req.signal.addEventListener("abort", abort, { once: true });
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: ReviewEvent) => { if (!cancelled) controller.enqueue(encodeReviewEvent(event)); };
      try {
        if (cancelled) return;
        const { words } = await transcribeBuffer(buffer, mime, { timeoutMs: 30_000 });
        if (cancelled) return;
        if (words.length === 0) { send({ type: "error", message: "We could not hear clear speech. Check your microphone and try again." }); return; }
        if ((words.at(-1)?.endMs ?? 0) > (MAX_AUDIO_SECONDS + 5) * 1000) { send({ type: "error", message: "For the demo, record just the short passage shown." }); return; }
        const sections = SAMPLE_SECTIONS.map((section, i) => ({ id: `demo-${i}`, name: section.name, body: section.body, targetSeconds: section.target_seconds, position: i }));
        let analysis = analyzeRehearsal({ sections, words, mode: "with-script", goal });
        const parsedAudio = inputAudio && parseAudioDelivery(inputAudio, analysis.durationMs);
        const acoustic = audioEvidenceForRehearsal(parsedAudio, words, analysis.sections);
        analysis = { ...analysis, audioStatus: acoustic.status, evidence: [...analysis.evidence, ...acoustic.evidence] };
        send({ type: "metrics", review: { analysis, feedback: null } });
        const metricsMs = Math.round(performance.now() - started);
        const coach = await generateCompactFeedback(analysis);
        if (cancelled) return;
        send({ type: "complete", review: { analysis, feedback: coach.feedback } });
        const coachingMs = Math.round(performance.now() - started);
        after(() => track("demo_report", { metrics_ms: metricsMs, coaching_ms: coachingMs, word_count: words.length, duration_ms: analysis.durationMs, output_tokens: coach.outputTokens, model: coach.model }, { anonId }));
      } catch (error) {
        console.warn("[demo] processing failed", { code: error instanceof Error ? error.name : "unknown" });
        send({ type: "error", message: "Processing could not finish. Your recording is still here. Try processing it again." });
      } finally {
        req.signal.removeEventListener("abort", abort);
        try { controller.close(); } catch { /* Response consumer already cancelled. */ }
      }
    },
    cancel() { cancelled = true; req.signal.removeEventListener("abort", abort); },
  });
  return new Response(stream, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store, no-transform", "X-Content-Type-Options": "nosniff" } });
}
