# Rehearsal processing operations

Status: deployed to production November 2, 2026. Hosted demo, authenticated recorder, owner access, immutable Storage, exactly-once debit and independent scheduled recovery passed. See `docs/verification/production-release.md`.

## Release sequence

1. Back up the database and inspect existing queued/transcribing/coaching sessions. Coordinate a short recording maintenance window; do not leave the old edge worker processing while switching workers.
2. Apply `web/supabase/migrations/20261102193736_rehearsal_processing.sql` through the normal reviewed migration process. It adds checkpoint/job/quota tables, service-only transactional RPCs, immutable recording rules, owner-only job reads, and practice-context guards. It preserves existing reports. Regenerate Supabase types against the migrated deployment and review the diff; checked-in types include the local migration contract.
3. Set Vercel server secrets: `SUPABASE_SERVICE_ROLE_KEY`, `DEEPGRAM_API_KEY`, `ANTHROPIC_API_KEY`, `DEMO_RATE_LIMIT_SECRET`, and `CRON_SECRET`. Public Supabase URL/anon key remain required. The demo fails closed without its quota database/key. Worker secrets must never enter client bundles.
4. Deploy the Next application with a 120-second function allowance. Install the one-minute `/api/sessions/recover` schedule in `web/vercel.json`. Verify the hosting plan supports minute-level cron; otherwise configure an external minute scheduler with exact `Authorization: Bearer <CRON_SECRET>`. Do not silently fall back to daily recovery. Preview deployments generally do not run Vercel cron; exercise the endpoint with a preview-only scheduler during acceptance.
5. Retire the old `transcribe` edge worker (the checked-in function is a 410 tombstone). The legacy `/api/coach/run` now accepts owner-authenticated requests only, so old edge-trigger calls will not process. Reconcile any pre-migration interrupted sessions by owner-authorized enqueue or reviewed service-role calls to `enqueue_rehearsal`; never rerun/debit completed reports.
6. Smoke-test a real authenticated upload, incremental metrics, complete report, credit counter, browser close/reopen, worker interruption/reclaim, foreign-owner denial, and anonymous quota exhaustion on the deployed preview before production approval. Confirm scheduled recovery logs occur without an open browser.

Production deployment and visual/product acceptance remain human decision points. This change does not by itself prove hosted cron execution, Storage HTTP policies, real customer recording quality, or production latency.

## Worker contract

`finalizeSession` validates recording metadata and calls `finalize_rehearsal`: storage existence, immutable finalization, and enqueue commit together. `after()` only accelerates the first attempt; the durable queue and independent scheduler provide recovery.

`POST /api/sessions/process` (also `/wake` and compatibility `/api/coach/run`) accepts `{session_id, retry?:boolean}` with owner cookie authentication. It durably enqueues before returning 202. Explicit retry resets an exhausted recoverable job; permanent input failures require a new take and cannot be restarted; ordinary wake does not reset attempts.

`GET /api/sessions/status?session_id=UUID` checks ownership, returns private/no-store JSON `{stage, review, retryable, errorCode, updatedAt}`, and exposes a schema-validated partial review after checkpoint. It never returns lease tokens. Stages are queued/transcribing/coaching/complete/failed. Historical reports remain readable.

`GET /api/sessions/recover` requires the configured bearer secret and drains up to three jobs concurrently. Leases last 150 seconds, exceeding the 120-second host function limit. All checkpoint/completion/failure mutations require the current unexpired lease token. Three attempts per stage are bounded; coaching retries reuse durable transcript/analysis. Completion inserts the report and increments the profile counter in one transaction; any failure rolls back both. Timing logs contain stage durations and job identifiers, never audio/transcripts/vendor response bodies.

Demo reservations use independent report/token buckets, HMAC IP identifiers, hourly per-IP and daily global limits. Reservation failures deny the billable request. Failed vendor calls retain the reservation to cap spend. Vercel's trusted forwarding header supplies the IP; other hosts must configure a trusted proxy.

## Verification evidence

`pnpm --dir web test:db` launches and destroys a temporary native PostgreSQL cluster with no external database connection. It applies every migration against a minimal Supabase auth/storage schema and exercises 49 checks, including concurrent lease claims, stale-worker fencing, explicit debit-failure rollback, concurrent exactly-once credit accounting, retry exhaustion, user/anonymous RPC denial, owner RLS, immutable uploads, current-version/scope ownership, and concurrent demo quota reservations. This verifies PostgreSQL semantics; it does not substitute for deployed Supabase Storage HTTP smoke tests.

Unit tests cover owner authorization and durable enqueue, checkpoint-before-coaching, retry without retranscription, sanitized vendor failures, no-speech failure, stale-worker abort, secret-protected recovery, and fail-closed demo quota behavior. Run `pnpm --dir web test`, `pnpm --dir web exec tsc --noEmit`, and the repository production build before release.

## Recovery and rollback

Check failed jobs by error code and timestamps using service-role tooling. Correct provider/configuration failures before explicit retries. Do not manually adjust credit counters to retry a report. A completed report is idempotent; its transaction owns the debit.

Pause scheduler and recording intake before reverting application processing. Preserve new tables/checkpoints/reports for recovery; destructive down-migration is not an incident first step. Reverting only the application is unsafe because old edge-trigger authorization and storage mutation behavior changed. Restore a compatible application/worker pair or forward-fix the new worker, then explicitly reconcile incomplete sessions. Existing legacy report rendering is retained.
