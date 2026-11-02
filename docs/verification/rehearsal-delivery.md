# Rehearsal coach: implementation handoff

**Release update:** deployed and verified November 2, 2026, following explicit user authorization. The original local handoff below is retained as history; current status and remaining limits are in `production-release.md`.

November 2, 2026. Built locally in `codex/rehearsal-coach`, isolated worktree `/Users/gracewilliams/Projects/speech-prep-rehearsal`. Original checkout preserved. Not deployed, migrated, merged or published.

## Product behavior

The review leads with one short takeaway, one strength and one next action. A timestamp plays the supporting recording moment. Timing, pace and detected hesitations stay visible; transcript, detailed moments and optional writing suggestions are secondary. Writing suggestions run only on request, are checked against exact script passages, and require review before applying.

The same review component powers the demo and saved rehearsals. The demo opens with a clearly labeled, playable synthesized example and no provider wait. A visitor can read a short passage, listen immediately after stopping, see measurements before coaching finishes, and retry processing the same captured recording after a failure.

Saved practices retain their script version, section scope, goal and source attempt. Comparisons require compatible passages and sufficient evidence. Section drills cannot inflate full-speech readiness. Upload retries verify exact saved audio bytes instead of overwriting recordings.

Actual audio supplies pitch movement and relative recorded-level measurements, with noise/clipping/voicing/gain-control gates and explicit abstention. Transcript timing is never described as vocal tone. The app does not infer confidence, personality or emotional state. Optional acoustic processing is capped at ten minutes; longer takes retain timing/filler feedback. This is measured delivery feedback, not validated subjective tone scoring.

The processing queue survives closing the browser. Persisted stages, lease fencing and transactional completion prevent competing workers from publishing stale reports or double charging. A scheduled recovery path is required at deployment. Anonymous limits reserve quota atomically before billable work.

## Verified locally

- 221 unit/route/component tests passed; one paid live benchmark is opt-in and skipped during ordinary test runs. Original pause regression tests retained. Tests cover malformed data, ownership, failure/retry, streamed response fragments, aligned practice scope, comparative evidence, writing anchors and concurrent writing saves, acoustic abstention, streaming teardown/reconnect and long transcript alignment.
- 39 checks against a temporary native PostgreSQL cluster cover migration semantics, RLS, grants, concurrent claims, lease fencing, rollback, exactly-once debit, immutable uploads, practice scope, retry exhaustion, permanent-input retry denial and concurrent demo quotas. This is not a deployed Storage HTTP test.
- Twelve Chromium and WebKit browser checks cover playable immediate example, keyboard disclosure, 390px layout, permission denial, captured-audio recovery, and progressive metrics while coaching remains pending. WebKit’s native MediaRecorder path also passed with the generated input. This is not a real Safari microphone/device test. Network coaching responses in these UI tests are controlled fixtures; native MediaRecorder uses a generated signal, never the user's microphone.
- Real Chromium MP3 and finalized WebM/Opus decoding passed through the production audio worker. Synthetic acoustic fixtures passed. Human speech accuracy is not established by these tests.
- TypeScript passed. ESLint has zero errors and four pre-existing warnings in unrelated/legacy code. Production build passed using local placeholder public configuration; no billing/database credentials were bundled or required for that compile.

## Speed evidence

Three post-fix live calls using the public synthesized audio returned first measurements in 524–848ms and complete validated coaching in 2381–3172ms. Each generated about 60 output tokens. See `live-latency.json`. These timings call the actual transcription/analysis/coaching functions; they exclude upload, client audio analysis, hosted queue delay and rendering. Three short synthetic runs are not a production p95 or an apples-to-apples comparison against a longer old demo.

The live check found a real integration bug: valid provider JSON was wrapped in a Markdown code fence. The parser now accepts one complete fenced JSON document while retaining strict evidence and claim validation. All three subsequent runs used validated coaching rather than the measured fallback.

## Remaining gates

1. Review copy/design with Gracie. Independent visual review found three concrete issues; they were fixed and archived in `.arty-ui/reviews/2026-11-02-rehearsal/`. The follow-up review is identified as self-review because the agent limit prevented resuming the critic. No unsupported claim of a blind competitor comparison.
2. Deploy a reviewed preview with the migration, server secrets, 120-second function allowance and minute-level recovery schedule. Local configuration lacks the service-role key needed for a real authenticated hosted walkthrough. Regenerate deployed database types and test Storage HTTP behavior, browser-close recovery and credit accounting before production.
3. Validate real consenting speakers and real devices, including Safari/AAC and mobile memory. `docs/audio-validation.md` supplies the protocol and opt-in audio-model benchmark adapter. No live Gemini benchmark or human annotation study was performed.
4. Measure hosted end-to-end latency across realistic durations/networks before declaring the p95 targets achieved.

Deployment order, compatibility constraints, interrupted-session reconciliation and rollback are in `docs/rehearsal-processing-operations.md`. Requirements and completion boundaries are in `docs/rehearsal-implementation-plan.md`.

## Reproduce

From `web/`: `pnpm install --frozen-lockfile`, `pnpm test`, `pnpm exec tsc --noEmit`, `pnpm lint`, `pnpm test:db`, `pnpm exec playwright install chromium webkit`, `pnpm test:e2e`, and `pnpm build` with the documented environment. The browser config starts a local server with placeholder public Supabase settings and never needs a real microphone.

Opt-in live timing: set `DEEPGRAM_API_KEY`, `ANTHROPIC_API_KEY` and `REHEARSAL_LIVE_BENCHMARK=1`, then run `pnpm exec vitest run src/lib/rehearsal/latency.live.test.ts`. It uploads only the checked-in public synthesized example and incurs vendor usage. Keep keys out of commands, reports and source control.
