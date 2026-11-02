import { matchesSecret } from "@/lib/processing-jobs";
import { drainRehearsals } from "@/lib/session-processing";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** Scheduled independently of browser visits; never accepts a browser cookie as worker authority. */
export async function GET(req: Request): Promise<Response> {
  if (!matchesSecret(req.headers.get("authorization"), process.env.CRON_SECRET ? `Bearer ${process.env.CRON_SECRET}` : undefined)) {
    return new Response("unauthorized", { status: 401 });
  }
  try {
    await drainRehearsals();
    return Response.json({ ok: true });
  } catch {
    console.error("[rehearsal] scheduled drain failed");
    return Response.json({ error: "processing_unavailable" }, { status: 503 });
  }
}
