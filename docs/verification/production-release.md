# Production release — November 2, 2026

User authorization: “Deploy and continue.” Production is https://www.speechprep.ai; public trial is `/demo`.

## Shipped

- Concise shared review, timed hesitation evidence, recorded pitch/relative level analysis, focused practice and comparisons, progressive demo results, optional writing suggestions.
- Durable processing, transactional report/credit delivery, immutable Storage inputs, minute-level Vercel recovery, atomic anonymous quota.
- Applied `20261102193736_rehearsal_processing` and `20261102194033_secure_rehearsal_read_views` on the existing Speech Prep Supabase project. Local new migration timestamps now match hosted history. Generated TypeScript types from the deployed schema.
- Retired the legacy transcribe edge worker with its 410 tombstone. The coach edge function was already retired. Added production `CRON_SECRET` and `DEMO_RATE_LIMIT_SECRET`. Existing service/provider credentials were retained. Vercel Pro supports the configured recovery schedule.
- Initial release deployment `dpl_65pvDsXF4JyAa5JqrYY9ZF1b4NaZ`, commit `4d8ffe5`, reached READY, passed the hosted demo check, and was promoted to the production domains. Subsequent source synchronization is recorded below.

## Hosted evidence

- Public `/demo` returned 200. A real upload of the synthesized public MP3 emitted a `metrics` event followed by a validated `complete` coach event in 3.43 seconds. This single diagnostic is not a p95.
- A temporary authenticated test user uploaded through real Storage policies. Finalization durably queued the take. Without a browser or manual wake, scheduled recovery completed it in 49.6 seconds including waiting for the next minute tick. This is a recovery latency, not the ordinary inline processing latency.
- Owner status returned the completed review; anonymous status was denied. Finalized audio overwrite was denied. Two concurrent wake requests after completion left the credit counter at exactly one.
- Chromium drove the actual signed-in recorder, Next server actions, upload, finalize, worker, saved report and focused comparison using the public synthesized audio as microphone input. The new take contained four audio-based pitch observations. Timestamped playback started successfully near the selected ten-second moment.
- The same-passage comparison correctly showed no filler-rate improvement when replaying the same audio. No artificial improvement was asserted.
- The synthetic account, recordings, speeches and sessions were removed and refresh sessions revoked after verification. No real customer's recording was used for the tests.

Artifacts: `hosted-rehearsal.json`, `hosted-browser.json`, `hosted-ownership.json`, `hosted-saved-review.png`, `hosted-browser-retry.png`.

## Additional release fixes

The hosted security review exposed existing `current_script`, `session_summaries` and `entitlements` views that bypassed base-table row policies. They now use `security_invoker`. Hosted anonymous checks returned zero rows; owner checks returned only the test user's rows. Trigger and scheduled-maintenance functions no longer expose anonymous/authenticated execution, and the update-time helper has a fixed search path. Security advisors no longer report those findings. The existing leaked-password-protection setting remains unchanged; service-only tables intentionally have no client RLS policies.

Local verification after these changes: 221 unit/route/component tests, 49 native PostgreSQL checks, TypeScript, and lint with no errors. The earlier 12 Chromium/WebKit walkthroughs and Vercel production build passed. Runtime error-log query for this deployment returned no entries during the verification window; this is not a claim about long-term reliability.

## Boundaries and follow-up

Real consenting-speaker coaching calibration, actual Safari/mobile microphone capture and memory profiling, and statistically meaningful production latency percentiles remain unproven. WebKit automation and synthetic audio are not substitutes. Browser-created WebM can expose an unknown native duration until playback; the app's measured duration remains visible and timestamped playback was verified.

Four pre-existing uploaded sessions date from May 4, 2026. They were left unchanged rather than silently generating and charging six-month-old reports. The owner-authorized recovery path is available.

Private pre-migration data and old edge source snapshots are stored outside the repository under `~/.codex/backups/speechprep/2026-11-02/`, restricted to the local user. They contain customer data and must not be committed or attached to a public issue. Deployment rollback must account for the new processing contracts; follow `docs/rehearsal-processing-operations.md`, preserve completed reports, and prefer a compatible forward fix.

## Re-running hosted checks

These checks create an isolated synthetic account and incur provider usage. Use secure environment injection for the project service key and public anon key. From `web/`, opt in with `ALLOW_HOSTED_REHEARSAL_CHECK=1` before running `scripts/verify-hosted-rehearsal.mjs`; then run `scripts/verify-hosted-browser.mjs`. Always finish with `scripts/cleanup-hosted-rehearsal.mjs` under the same explicit opt-in. State and temporary credentials are held only in a mode-0600 file under `/tmp` and removed by cleanup. Do not run concurrent copies.
