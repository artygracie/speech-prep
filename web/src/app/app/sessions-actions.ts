"use server";

// Session lifecycle actions:
//
//   1. createSession      — call when user hits Record. Inserts a session
//                           row in 'recording' status, returns its id +
//                           a signed upload URL into the recordings bucket.
//                           Throws PaywallError if the user is out of
//                           free sessions and has no paid entitlement.
//   2. finalizeSession    — call when MediaRecorder yields its final blob.
//                           Updates the session row with audio metadata and
//                           enqueues durable processing in the
//                           background. The session credit is NOT debited
//                           here — the worker debits atomically on report delivery,
//                           so failed runs never burn a free session.
//   3. deleteSession      — destructive cleanup; removes audio + row.
//
// Storage layout: {user_id}/{session_id}.{ext}.

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { asJson, UUID_PATTERN, MAX_RECORDING_BYTES, MAX_RECORDING_MS, AUDIO_MIME_EXTENSIONS } from "@/lib/processing-jobs";
import { processRehearsal } from "@/lib/session-processing";
import { parseAudioDelivery } from "@/lib/rehearsal/audio-evidence";
import { createClient } from "@/lib/supabase/server";

import { parsePracticeContext, scopePracticeSections } from "@/lib/rehearsal/practice";
import type { PracticeContext } from "@/lib/rehearsal/types";

const BUCKET = "recordings";

// Mark a session as failed without uploading audio. Called when the
// user navigates away mid-recording (the beforeunload handler in the
// recorder fires this via /api/sessions/abandon — beacons can't call
// server actions directly). Idempotent.
export async function abandonSession(sessionId: string): Promise<void> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return; // logged out; nothing to do
  await supabase
    .from("sessions")
    .update({ status: "failed" })
    .eq("id", sessionId)
    .eq("user_id", user.id)
    .eq("status", "recording"); // only flip from 'recording'; don't clobber an in-progress upload
}

// Discriminated result so the client can branch cleanly. Server actions
// in Next 16 surface uncaught throws as opaque 500s; returning a result
// lets the recorder show a paywall CTA without seeing a server error.
export type CreateSessionResult =
  | { ok: true; sessionId: string; uploadPathPrefix: string }
  | { ok: false; reason: "paywall_no_sessions"; message: string }
  | { ok: false; reason: "paywall_wrong_speech"; message: string }
  | { ok: false; reason: "speech_not_found"; message: string }
  | { ok: false; reason: "internal"; message: string }
  | { ok: false; reason: "invalid_practice"; message: string };

export async function createSession(
  speechId: string,
  mode: "with-script" | "freestyle",
  practice?: { context: PracticeContext; scriptVersionId: string },
): Promise<CreateSessionResult> {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) redirect("/login");

    if (mode !== "with-script" && mode !== "freestyle") {
      return { ok: false, reason: "invalid_practice", message: "Choose a valid practice mode." };
    }

    // ---------- Profile guarantee ----------
    // The auth → profile trigger should run at signup, but if it ever
    // fails or there's a race, the entitlements view returns nothing
    // and we'd false-paywall a brand-new user. Lazy-create here.
    const { data: existingProfile } = await supabase
      .from("profiles")
      .select("id")
      .eq("id", user.id)
      .maybeSingle();
    if (!existingProfile) {
      await supabase.from("profiles").insert({
        id: user.id,
        email: user.email ?? `unknown-${user.id}@speechprep.local`,
        plan: "free",
        sessions_used: 0,
      });
    }

    // ---------- Entitlement check ----------
    // Use maybeSingle so a missing row doesn't throw — it returns null
    // and we treat that the same as "not entitled".
    const { data: ent } = await supabase
      .from("entitlements")
      .select("plan, is_entitled, free_sessions_remaining, one_shot_speech_id")
      .eq("user_id", user.id)
      .maybeSingle();
    if (!ent || ent.is_entitled === false) {
      return {
        ok: false,
        reason: "paywall_no_sessions",
        message:
          "You've used your free rehearsal. Get the Event Pass — $24 once for 30 days of unlimited rehearsals on this speech — or subscribe to rehearse everything.",
      };
    }
    if (
      ent.plan === "single_speech" &&
      ent.one_shot_speech_id &&
      ent.one_shot_speech_id !== speechId
    ) {
      return {
        ok: false,
        reason: "paywall_wrong_speech",
        message:
          "Your Event Pass covers a different speech. Buy a pass for this one, or subscribe to rehearse any speech.",
      };
    }

    // Find the speech and its current version.
    const { data: speech, error } = await supabase
      .from("speeches")
      .select("id, current_version")
      .eq("id", speechId)
      .maybeSingle();
    if (error || !speech) {
      return { ok: false, reason: "speech_not_found", message: "Speech not found." };
    }

    // Resolve the script_version_id for the current_version.
    const { data: ver, error: verErr } = await supabase
      .from("script_versions")
      .select("id")
      .eq("speech_id", speechId)
      .eq("v", speech.current_version)
      .maybeSingle();
    if (verErr || !ver) {
      return { ok: false, reason: "internal", message: "Couldn't load script version." };
    }

    let practiceContext: PracticeContext | null;
    try {
      practiceContext = parsePracticeContext(practice?.context);
      if (practice && practice.scriptVersionId !== ver.id) {
        throw new Error("Your script changed. Reload the recorder before starting this practice.");
      }
      const { data: scopeSections, error: scopeError } = await supabase.from("sections")
        .select("id").eq("script_version_id", ver.id);
      if (scopeError || !scopeSections?.length) throw new Error("Could not load the practice sections.");
      scopePracticeSections(scopeSections, practiceContext);
      if (practiceContext?.sourceSessionId) {
        const { data: source } = await supabase.from("sessions")
          .select("speech_id, script_version_id, mode, user_id")
          .eq("id", practiceContext.sourceSessionId).eq("user_id", user.id).maybeSingle();
        if (!source || source.speech_id !== speechId) throw new Error("The earlier recording could not be found.");
        if (source.script_version_id !== ver.id) throw new Error("Your script changed since that recording. Choose a section from your latest script.");
        // Mode changes are allowed; the comparison explains why no delta is shown.
      }
    } catch (error) {
      return { ok: false, reason: "invalid_practice", message: error instanceof Error ? error.message : "Invalid practice context." };
    }

    const { data: session, error: sessErr } = await supabase
      .from("sessions")
      .insert({
        speech_id: speechId,
        script_version_id: ver.id,
        user_id: user.id,
        mode,
        status: "recording",
        tags: [],
        practice_context: practiceContext,
      })
      .select("id")
      .single();
    if (sessErr || !session) {
      return { ok: false, reason: "internal", message: "Couldn't create the session row." };
    }

    return {
      ok: true,
      sessionId: session.id,
      uploadPathPrefix: `${user.id}/`,
    };
  } catch (err) {
    console.error("[createSession] threw", err);
    return {
      ok: false,
      reason: "internal",
      message: err instanceof Error ? err.message : "Unknown server error.",
    };
  }
}

export async function finalizeSession(args: {
  sessionId: string;
  audioPath: string;
  audioMime: string;
  audioBytes: number;
  durationMs: number;
  tags: { kind: string; atMs: number }[];
  audioAnalysis?: unknown;
}): Promise<void> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const mime = args.audioMime.split(";")[0].trim();
  const extension = AUDIO_MIME_EXTENSIONS[mime];
  if (!UUID_PATTERN.test(args.sessionId) || !extension ||
    args.audioPath !== `${user.id}/${args.sessionId}.${extension}` ||
    !Number.isSafeInteger(args.audioBytes) || args.audioBytes < 1 || args.audioBytes > MAX_RECORDING_BYTES ||
    !Number.isSafeInteger(args.durationMs) || args.durationMs < 1 || args.durationMs > MAX_RECORDING_MS ||
    !Array.isArray(args.tags) || args.tags.length > 1000 || args.tags.some((tag) =>
      typeof tag.kind !== "string" || tag.kind.length > 80 || !Number.isFinite(tag.atMs) || tag.atMs < 0 || tag.atMs > args.durationMs)) {
    throw new Error("Invalid recording metadata. Please record again.");
  }
  const acoustic = parseAudioDelivery(args.audioAnalysis, args.durationMs);
  // Ownership, immutability, upload existence and enqueue are one database transaction.
  const { data: speechId, error } = await createAdminClient().rpc("finalize_rehearsal", {
    p_session_id: args.sessionId, p_user_id: user.id, p_audio_path: args.audioPath,
    p_audio_mime: mime, p_audio_bytes: args.audioBytes, p_duration_ms: args.durationMs,
    p_tags: asJson(args.tags), p_audio_analysis: asJson(acoustic),
  });
  if (error || !speechId) throw new Error("We couldn't save this recording. Please try uploading it again.");
  // after() provides the fast path. The persisted queue and scheduled drain recover interrupted work.
  after(async () => { await processRehearsal(args.sessionId); });
  revalidatePath(`/app/speeches/${speechId}`);
  revalidatePath(`/app/speeches/${speechId}/sessions/${args.sessionId}`);
}

export async function deleteSession(sessionId: string): Promise<void> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: session } = await supabase
    .from("sessions")
    .select("audio_path, speech_id")
    .eq("id", sessionId)
    .single();
  if (!session) return;

  if (session.audio_path) {
    await supabase.storage.from(BUCKET).remove([session.audio_path]);
  }
  await supabase.from("sessions").delete().eq("id", sessionId);
  revalidatePath(`/app/speeches/${session.speech_id}`);
}

// Build a temporary signed URL for playback. Storage RLS keeps this
// scoped to the row owner.
export async function getPlaybackUrl(audioPath: string, expiresInSec = 60 * 30): Promise<string> {
  const supabase = await createClient();
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(audioPath, expiresInSec);
  if (error || !data) throw error ?? new Error("Failed to sign URL");
  return data.signedUrl;
}
