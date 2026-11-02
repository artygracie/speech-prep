// Bounded short-lived token for live transcript. Token and report quotas are reserved independently.
import { reserveDemoUsage } from "@/lib/demo-limits";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TTL_SECONDS = 60;

export async function POST(req: Request): Promise<Response> {
  const reservation = await reserveDemoUsage(req, "token");
  if (reservation !== "allowed") {
    return Response.json({ error: reservation === "limited" ? "rate_limited" : "busy" }, { status: reservation === "limited" ? 429 : 503 });
  }

  // .trim(): a trailing newline pasted into the secret is the #1 cause of
  // "Invalid credentials" against Deepgram with an otherwise-valid key.
  const apiKey = (process.env.DEEPGRAM_API_KEY ?? "").trim();
  if (!apiKey) {
    return Response.json({ error: "transcription_unavailable" }, { status: 503 });
  }

  try {
    const grant = await fetch("https://api.deepgram.com/v1/auth/grant", {
      method: "POST",
      headers: { Authorization: `Token ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ ttl_seconds: TTL_SECONDS }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!grant.ok) {
      console.error("[demo/stream-token] grant failed", { status: grant.status });
      return Response.json({ error: "grant_failed", status: grant.status }, { status: 502 });
    }
    const { access_token, expires_in } = (await grant.json()) as {
      access_token?: string;
      expires_in?: number;
    };
    if (!access_token) return Response.json({ error: "grant_failed" }, { status: 502 });
    return Response.json({ token: access_token, expiresIn: expires_in ?? TTL_SECONDS });
  } catch {
    console.error("[demo/stream-token] grant unavailable");
    return Response.json({ error: "grant_failed" }, { status: 502 });
  }
}
