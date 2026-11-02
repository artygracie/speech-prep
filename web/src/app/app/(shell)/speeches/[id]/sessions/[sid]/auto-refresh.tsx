"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { processingFailureMessage, type ProcessingStatus } from "@/lib/processing-status";

/** Poll only the tiny status resource; refresh server data at useful checkpoints. */
export function AutoRefresh({ sessionId, stage, metricsReady, retryable = true, errorCode = null }: {
  sessionId: string;
  stage: ProcessingStatus["stage"];
  metricsReady: boolean;
  retryable?: boolean;
  errorCode?: string | null;
}) {
  const router = useRouter();
  const [message, setMessage] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [restart, setRestart] = useState(0);

  useEffect(() => {
    if (stage === "complete" || (stage === "failed" && !retrying)) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let count = 0;
    let failures = 0;
    const poll = async () => {
      try {
        const response = await fetch(`/api/sessions/status?session_id=${encodeURIComponent(sessionId)}`, {
          signal: controller.signal, cache: "no-store",
        });
        if (!response.ok) throw new Error("Status unavailable");
        const result = await response.json() as ProcessingStatus;
        failures = 0;
        if (result.stage === "complete" || result.stage === "failed" || (!metricsReady && result.review?.analysis)) {
          setRetrying(false);
          router.refresh();
          return;
        }
      } catch {
        if (controller.signal.aborted) return;
        failures += 1;
      }
      count += 1;
      if (count >= 100 || failures >= 5) {
        setMessage("Your recording is saved. Processing can continue while you leave this page. Check again when you are ready.");
        return;
      }
      timer = setTimeout(poll, Math.min(10_000, 1500 * Math.max(1, failures)));
    };
    timer = setTimeout(poll, 1000);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [sessionId, stage, metricsReady, router, restart, retrying]);

  async function retry() {
    setSubmitting(true);
    setMessage(null);
    try {
      const response = await fetch("/api/sessions/process", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ session_id: sessionId, retry: true }),
      });
      if (!response.ok) throw new Error("Retry unavailable");
      setRetrying(true);
      router.refresh();
      setRestart((value) => value + 1);
    } catch {
      setRetrying(false);
      setMessage("We could not restart processing. Your recording is still saved. Try again shortly.");
    } finally {
      setSubmitting(false);
    }
  }

  if (stage === "complete") return null;
  return (
    <div role="status" className="mt-6 text-body-sm" style={{ color: "var(--color-muted-ash)" }}>
      <p>{message ?? (retrying || submitting ? "Retrying your saved recording…" : stage === "failed"
        ? processingFailureMessage(errorCode)
        : metricsReady ? "Your measurements are ready. Choosing one useful thing to practice…"
        : "Your recording is saved. Preparing the first measurements…")}</p>
      {(stage === "failed" || message) && (
        <div className="mt-3 flex gap-3 flex-wrap">
          {retryable && <button className="btn-light" type="button" disabled={retrying || submitting} onClick={retry}>Retry feedback</button>}
          <button className="btn-ghost" type="button" onClick={() => { setMessage(null); setRestart((value) => value + 1); router.refresh(); }}>Check again</button>
        </div>
      )}
    </div>
  );
}
