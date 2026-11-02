import "server-only";
import { after } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { enqueueRehearsal, UUID_PATTERN } from "@/lib/processing-jobs";
import { processRehearsal } from "@/lib/session-processing";

/** Owner-authorized enqueue. No host-derived internal fetch or forwarded cookies. */
export async function requestSessionProcessing(req: Request): Promise<Response> {
  let body: unknown;
  try { body = await req.json(); } catch { return Response.json({ error: "invalid_request" }, { status: 400 }); }
  if (!body || typeof body !== "object" || !("session_id" in body) ||
    typeof body.session_id !== "string" || !UUID_PATTERN.test(body.session_id) ||
    ("retry" in body && typeof body.retry !== "boolean")) {
    return Response.json({ error: "invalid_request" }, { status: 400 });
  }
  const id = body.session_id;
  const client = await createClient();
  const { data: { user } } = await client.auth.getUser();
  if (!user) return Response.json({ error: "unauthorized" }, { status: 401 });
  const { data: session, error } = await client.from("sessions").select("user_id,audio_path").eq("id", id).maybeSingle();
  if (error) return Response.json({ error: "unavailable" }, { status: 503 });
  if (!session || session.user_id !== user.id) return Response.json({ error: "not_found" }, { status: 404 });
  if (!session.audio_path) return Response.json({ error: "recording_not_ready" }, { status: 409 });
  try {
    await enqueueRehearsal(id, user.id, "retry" in body && body.retry === true);
    after(async () => { await processRehearsal(id); });
    return Response.json({ accepted: true }, { status: 202 });
  } catch {
    return Response.json({ error: "unavailable" }, { status: 503 });
  }
}
