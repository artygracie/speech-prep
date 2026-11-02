import { createClient } from "@/lib/supabase/server";
import { UUID_PATTERN } from "@/lib/processing-jobs";
import { processingStatus } from "@/lib/processing-status";
import { parseRehearsalReview } from "@/lib/rehearsal/feedback";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  const id = new URL(req.url).searchParams.get("session_id");
  if (!id || !UUID_PATTERN.test(id)) return Response.json({ error: "invalid_request" }, { status: 400 });
  const client = await createClient();
  const { data: { user } } = await client.auth.getUser();
  if (!user) return Response.json({ error: "unauthorized" }, { status: 401 });
  const { data: session, error: sessionError } = await client.from("sessions").select("user_id,updated_at").eq("id", id).maybeSingle();
  if (sessionError) return Response.json({ error: "unavailable" }, { status: 503 });
  if (!session || session.user_id !== user.id) return Response.json({ error: "not_found" }, { status: 404 });
  const [job, report] = await Promise.all([
    client.from("session_processing_jobs").select("status,stage,analysis,last_error_code,updated_at").eq("session_id", id).maybeSingle(),
    client.from("ai_reports").select("id,rehearsal").eq("session_id", id).maybeSingle(),
  ]);
  if (job.error || report.error) return Response.json({ error: "unavailable" }, { status: 503 });
  const result = processingStatus(job.data, parseRehearsalReview(report.data?.rehearsal), session.updated_at);
  if (report.data && !result.review) result.stage = "complete"; // Historical report uses the existing renderer.
  return Response.json(result, { headers: { "Cache-Control": "private, no-store" } });
}
