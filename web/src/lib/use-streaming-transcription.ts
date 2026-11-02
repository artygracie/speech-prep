"use client";

// useStreamingTranscription — the streaming pipe.
//
// What it does:
//   1. Accepts an existing MediaStream from the recorder
//   2. Asks our /functions/v1/deepgram-token edge function for a 60s
//      access token (renews automatically)
//   3. Opens a websocket directly to Deepgram's /v1/listen endpoint
//   4. Pumps PCM audio from the stream over the socket using an
//      AudioWorklet (more reliable than MediaRecorder for streaming)
//   5. Emits onWord callbacks as Deepgram sends final word results
//
// What it doesn't do:
//   - Maintain alignment state (live-align.ts does that)
//   - Render anything (the bottom bar does that)
//   - Replace the post-recording transcribe edge function (we still
//     run that on stop for the canonical record — see comments below)

import { useCallback, useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";

type StreamingWord = {
  word: string;
  startMs: number;
  endMs: number;
  confidence: number;
  isFinal: boolean;
};

export type StreamingStatus =
  | "idle"
  | "connecting"
  | "live"
  | "reconnecting"
  | "stopped"
  | "error";

type Hook = {
  status: StreamingStatus;
  errorMsg: string | null;
  start: (stream: MediaStream) => Promise<void>;
  stop: () => void;
};

type Opts = {
  onWord: (w: StreamingWord) => void;
  // The words of the utterance still in flight, replaced on every interim
  // result and emptied when it finalises. For live caption views only:
  // interim words get rewritten, so nothing should align against them.
  onInterim?: (words: string[]) => void;
  // Where to get the short-lived Deepgram token. Defaults to the authed
  // edge function, which needs a Supabase session. The anonymous demo
  // passes its own rate-limited endpoint instead — this is the only auth
  // coupling in the hook, so it is the only thing the demo overrides.
  getToken?: () => Promise<{ token: string; expiresIn?: number }>;
  // Called when the connection drops mid-recording. The recorder
  // should keep capturing locally — we still upload the full audio
  // blob on stop, and the post-recording transcribe job will produce
  // the canonical transcript even if streaming failed.
  onConnectionLost?: () => void;
};

const DG_URL =
  "wss://api.deepgram.com/v1/listen?" +
  new URLSearchParams({
    model: "nova-3",
    punctuate: "true",
    interim_results: "true",
    smart_format: "true",
    encoding: "linear16",
    sample_rate: "16000",
    channels: "1",
    endpointing: "300",
    filler_words: "true",
  }).toString();

export function useStreamingTranscription(opts: Opts): Hook {
  const [status, setStatus] = useState<StreamingStatus>("idle");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // We hold mutable refs for everything that needs to survive across
  // start/stop without triggering re-renders. The component using this
  // hook only cares about status + errorMsg.
  const wsRef = useRef<WebSocket | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const sourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const workletNodeRef = useRef<AudioWorkletNode | null>(null);
  const sessionRef = useRef<AbortController | null>(null);

  const optsRef = useRef(opts);
  useEffect(() => {
    optsRef.current = opts;
  }, [opts]);

  // ----- Token fetch -----
  const fetchToken = useCallback(async (): Promise<string> => {
    const custom = optsRef.current.getToken;
    if (custom) {
      const { token } = await custom();
      return token;
    }
    const supabase = createClient();
    const {
      data: { session },
    } = await supabase.auth.getSession();
    if (!session) throw new Error("Not signed in");
    const url = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/deepgram-token`;
    const resp = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${session.access_token}`,
        "Content-Type": "application/json",
      },
      body: "{}",
    });
    if (!resp.ok) {
      const body = await resp.text().catch(() => "");
      throw new Error(`token endpoint ${resp.status}: ${body.slice(0, 200)}`);
    }
    const json = (await resp.json()) as { token?: string; expiresIn?: number; error?: string };
    if (!json.token) throw new Error(json.error ?? "no token returned");
    return json.token;
  }, []);

  // ----- Websocket setup -----
  // Deepgram browser auth, take three:
  //   - `["token", apiKey]` works for long-lived API keys
  //   - `?access_token=…` only works on /v1/auth/grant, not /v1/listen
  //   - `["bearer", jwt]` is the documented path for short-lived
  //     access tokens minted via /auth/grant. We're on the third.
  const openSocket = useCallback(async (signal: AbortSignal): Promise<WebSocket> => {
    const token = await fetchToken();
    signal.throwIfAborted();
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(DG_URL, ["bearer", token]);
      ws.binaryType = "arraybuffer";
      const finish = () => {
        clearTimeout(timeout);
        signal.removeEventListener("abort", abort);
        ws.removeEventListener("close", failed);
      };
      const abort = () => {
        finish();
        ws.close();
        reject(new DOMException("Stopped", "AbortError"));
      };
      const failed = () => {
        finish();
        reject(new Error("Live captions could not connect"));
      };
      const timeout = setTimeout(() => {
        finish();
        ws.close();
        reject(new Error("Live captions connection timed out"));
      }, 8000);
      signal.addEventListener("abort", abort, { once: true });
      ws.addEventListener("close", failed);
      ws.addEventListener("open", () => {
        finish();
        resolve(ws);
      }, { once: true });
    });
  }, [fetchToken]);

  // ----- Audio worklet (PCM 16-bit @ 16kHz) -----
  // We can't import a separate file at build time inside a hook safely,
  // so we ship the worklet source as a Blob URL. The worklet downsamples
  // to 16kHz mono Int16 frames and posts them to the main thread.
  const ensureWorklet = useCallback(async (ctx: AudioContext): Promise<void> => {
    const src = `
      class PCMWorklet extends AudioWorkletProcessor {
        constructor() {
          super();
          this._target = 16000;
          // The browser's sample rate vs our target. We compute a
          // rolling read offset for provisional live captions.
          this._step = sampleRate / this._target;
          this._readPos = 0;
        }
        process(inputs) {
          const input = inputs[0];
          if (!input || input.length === 0) return true;
          const ch = input[0];
          if (!ch) return true;
          // Downsample by simple linear interpolation to 16kHz int16.
          const frames = [];
          while (this._readPos < ch.length) {
            const i = Math.floor(this._readPos);
            const f = this._readPos - i;
            const a = ch[i] || 0;
            const b = ch[i + 1] !== undefined ? ch[i + 1] : a;
            const sample = a + (b - a) * f;
            const s = Math.max(-1, Math.min(1, sample));
            frames.push(s < 0 ? s * 0x8000 : s * 0x7fff);
            this._readPos += this._step;
          }
          this._readPos -= ch.length;
          if (frames.length > 0) {
            const out = new Int16Array(frames);
            this.port.postMessage(out.buffer, [out.buffer]);
          }
          return true;
        }
      }
      registerProcessor("pcm-worklet", PCMWorklet);
    `;
    const blob = new Blob([src], { type: "application/javascript" });
    const url = URL.createObjectURL(blob);
    try {
      await ctx.audioWorklet.addModule(url);
    } finally {
      URL.revokeObjectURL(url);
    }
  }, []);

  const cleanup = useCallback(() => {
    sessionRef.current?.abort();
    sessionRef.current = null;
    if (workletNodeRef.current) workletNodeRef.current.port.onmessage = null;
    try { workletNodeRef.current?.disconnect(); } catch {}
    try { sourceRef.current?.disconnect(); } catch {}
    void audioCtxRef.current?.close().catch(() => {});
    workletNodeRef.current = null;
    sourceRef.current = null;
    audioCtxRef.current = null;
    const ws = wsRef.current;
    wsRef.current = null;
    if (ws?.readyState === WebSocket.OPEN) {
      try { ws.send(JSON.stringify({ type: "CloseStream" })); } catch {}
    }
    try { ws?.close(); } catch {}
  }, []);

  const start = useCallback(async (stream: MediaStream) => {
    cleanup();
    const session = new AbortController();
    sessionRef.current = session;
    const current = () => sessionRef.current === session && !session.signal.aborted;
    setErrorMsg(null);
    setStatus("connecting");
    // Provisional streaming clock counts captured PCM, including dropped packets
    // during reconnect. Final recording timestamps always come from batch ASR.
    let capturedSamples = 0;
    const fail = () => {
      if (!current()) return;
      cleanup();
      setErrorMsg("Live captions are unavailable. Your recording is still being saved.");
      setStatus("error");
    };
    const connect = async (retry: boolean): Promise<void> => {
      const ws = await openSocket(session.signal);
      if (!current()) { ws.close(); return; }
      wsRef.current = ws;
      const offsetMs = capturedSamples / 16;
      ws.addEventListener("message", (ev) => {
        if (!current() || wsRef.current !== ws || typeof ev.data !== "string") return;
        let msg: DeepgramMessage;
        try { msg = JSON.parse(ev.data) as DeepgramMessage; } catch { return; }
        if (msg.type !== "Results") return;
        const alt = msg.channel?.alternatives?.[0];
        if (!alt || !Array.isArray(alt.words)) return;
        const words = alt.words.filter((w) => typeof w.word === "string" &&
          Number.isFinite(w.start) && Number.isFinite(w.end) && w.start >= 0 && w.end >= w.start);
        if (!msg.is_final) {
          optsRef.current.onInterim?.(words.map((w) => w.punctuated_word ?? w.word));
          return;
        }
        optsRef.current.onInterim?.([]);
        for (const w of words) optsRef.current.onWord({
          word: w.punctuated_word ?? w.word,
          startMs: Math.round(offsetMs + w.start * 1000),
          endMs: Math.round(offsetMs + w.end * 1000),
          confidence: Number.isFinite(w.confidence) ? Math.max(0, Math.min(1, w.confidence)) : 0,
          isFinal: true,
        });
      });
      ws.addEventListener("close", () => {
        if (!current() || wsRef.current !== ws) return;
        wsRef.current = null;
        optsRef.current.onInterim?.([]);
        optsRef.current.onConnectionLost?.();
        if (retry) {
          setStatus("reconnecting");
          void connect(false).catch(fail);
        } else fail();
      });
      if (workletNodeRef.current) setStatus("live");
    };
    try {
      await connect(true);
      if (!current()) return;
      const ctx = new AudioContext();
      audioCtxRef.current = ctx;
      await ensureWorklet(ctx);
      if (!current()) return;
      const source = ctx.createMediaStreamSource(stream);
      const node = new AudioWorkletNode(ctx, "pcm-worklet");
      sourceRef.current = source;
      workletNodeRef.current = node;
      node.port.onmessage = (ev) => {
        if (!current() || !(ev.data instanceof ArrayBuffer)) return;
        capturedSamples += ev.data.byteLength / 2;
        const ws = wsRef.current;
        if (ws?.readyState === WebSocket.OPEN) {
          try { ws.send(ev.data); } catch { ws.close(); }
        }
      };
      source.connect(node);
      // No destination connection: the speaker must not hear an echo.
      if (wsRef.current?.readyState === WebSocket.OPEN) setStatus("live");
    } catch { fail(); }
  }, [cleanup, ensureWorklet, openSocket]);

  const stop = useCallback(() => {
    cleanup();
    setStatus("stopped");
  }, [cleanup]);

  useEffect(() => cleanup, [cleanup]);

  return { status, errorMsg, start, stop };
}

// ---------- Deepgram message types ----------
type DeepgramMessage = {
  type?: string;
  is_final?: boolean;
  channel?: {
    alternatives?: Array<{
      transcript?: string;
      words?: Array<{
        word: string;
        punctuated_word?: string;
        start: number;
        end: number;
        confidence: number;
      }>;
    }>;
  };
};
