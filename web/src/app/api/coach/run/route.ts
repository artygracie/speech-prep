// Compatibility endpoint for old report pages. Only the shared fenced worker writes results.
import { requestSessionProcessing } from "@/lib/processing-request";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;
export const POST = requestSessionProcessing;
