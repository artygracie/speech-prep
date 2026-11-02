import "server-only";
import { createHmac } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";

export { MAX_AUDIO_BYTES, MAX_AUDIO_SECONDS } from "@/lib/demo-config";

export function clientIp(req: Request): string {
  // Vercel overwrites this header. On other hosts, configure a trusted reverse proxy.
  return req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip")?.trim() || "unknown";
}

/** Reserve before any billable request. Errors fail closed; failed runs retain their reservation. */
export async function reserveDemoUsage(req: Request, kind: "report" | "token" = "report"): Promise<"allowed" | "limited" | "unavailable"> {
  const secret = process.env.DEMO_RATE_LIMIT_SECRET || process.env.COACH_TRIGGER_SECRET;
  if (!secret) return "unavailable";
  const hash = createHmac("sha256", secret).update(clientIp(req)).digest("hex");
  try {
    const { data, error } = await createAdminClient().rpc("reserve_demo_usage", { p_ip_hash: hash, p_kind: kind });
    if (error) return "unavailable";
    return data ? "allowed" : "limited";
  } catch { return "unavailable"; }
}
