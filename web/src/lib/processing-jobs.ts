import "server-only";
import { timingSafeEqual } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Database, Json } from "@/types/database.types";

export type ProcessingJob = Database["public"]["Tables"]["session_processing_jobs"]["Row"];
export const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const MAX_RECORDING_BYTES = 100 * 1024 * 1024;
export const MAX_RECORDING_MS = 60 * 60 * 1000;
export const AUDIO_MIME_EXTENSIONS: Record<string, string> = {
  "audio/webm": "webm", "audio/mp4": "m4a", "audio/ogg": "ogg",
  "audio/wav": "wav", "audio/x-wav": "wav", "audio/mpeg": "mp3",
};

/** JSON serialization strips undefined, keeping our DB boundary explicit. */
export function asJson(value: unknown): Json {
  return JSON.parse(JSON.stringify(value)) as Json;
}

export function matchesSecret(value: string | null, secret: string | undefined): boolean {
  if (!value || !secret) return false;
  const a = Buffer.from(value), b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function enqueueRehearsal(sessionId: string, userId: string, retry = false) {
  const { error } = await createAdminClient().rpc("enqueue_rehearsal", {
    p_session_id: sessionId, p_user_id: userId, p_retry: retry,
  });
  if (error) throw new Error(`enqueue_rehearsal: ${error.code}`);
}

export async function claimRehearsal(sessionId?: string): Promise<ProcessingJob | null> {
  const { data, error } = await createAdminClient().rpc("claim_rehearsal", {
    ...(sessionId ? { p_session_id: sessionId } : {}),
  });
  if (error) throw new Error(`claim_rehearsal: ${error.code}`);
  return data?.[0] ?? null;
}
