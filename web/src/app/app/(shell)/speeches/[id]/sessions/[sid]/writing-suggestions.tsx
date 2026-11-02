"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { requestWritingSuggestions } from "@/app/app/writing-actions";
import { AutoDraftButton } from "./auto-draft-button";

export function WritingSuggestions({ sessionId, speechId, hasSuggestions }: { sessionId: string; speechId: string; hasSuggestions: boolean }) {
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  const router = useRouter();
  return <div className="card-bordered mb-6" style={{ padding: 20 }}>
    <h3 className="text-heading-sm">Want help with the words?</h3>
    <p className="text-body-sm mt-2 mb-4">Optional writing suggestions for this practice. Review each change before updating your script.</p>
    {hasSuggestions ? <AutoDraftButton sessionId={sessionId} speechId={speechId} enabled />
      : <button type="button" className="btn-light" disabled={pending} onClick={() => {
        setMessage(null);
        startTransition(async () => {
          try {
            const result = await requestWritingSuggestions(sessionId);
            setMessage(result.count ? "Suggestions are ready below. Your script has not changed." : "No writing changes suggested. Keep practicing your delivery.");
            router.refresh();
          } catch (error) { setMessage(error instanceof Error ? error.message : "Suggestions are unavailable right now."); }
        });
      }}>{pending ? "Considering the wording…" : "Suggest writing improvements"}</button>}
    {message && <p role="status" className="text-body-sm mt-3">{message}</p>}
  </div>;
}
