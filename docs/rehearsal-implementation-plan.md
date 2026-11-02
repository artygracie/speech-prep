# Rehearsal coach implementation plan

Status: deployed and hosted verification passed November 2, 2026. Real-speaker calibration remains open; see `docs/verification/production-release.md`. Owner: Codex with Gracie. Updated November 2, 2026.

## Outcome and authorization

Implement the approved assessment in `docs/evaluations/2026-09-20-speechprep/recommendation.md`: record, inspect a real moment, practice one change, compare. Gracie explicitly authorized planning, implementation, delegated work, and aggressive testing. Production release and final design/copy review occur after a concrete verified build; no production migration or deployment is needed to develop or test the changes.

Success is a useful first result, one understandable evidence-backed action, a correctly scoped retry, and a truthful comparison. Targets for short takes: first useful result within 5 seconds and concise coaching within 15 seconds p95; demo coaching within 10 seconds p95. Record actual measurements separately from targets. No fabricated percentile or synthetic-audio human-quality claim.

## Baseline and integration strategy

- Isolated worktree: `/Users/gracewilliams/Projects/speech-prep-rehearsal`, branch `codex/rehearsal-coach`, based on `3e3a24c` (newest landing branch, including recorder reliability and interim brief-mode work).
- Preserve current working tree changes in `speech prep` untouched.
- Reuse existing alignment, script versioning, playback, and house design patterns. Inspect unmerged debrief code for reusable concepts; avoid importing its stale surrounding application wholesale.
- Current correctness issues: subset recordings analyzed against all sections; no in-flight work claim; detached transcription kickoff; nontransactional credit delivery; tone inferred from word-rate variation; ordinary “like” counted as filler; results gated on prose generation.

## Requirements and work packages

### R1. Evidence and concise coaching

- [x] One versioned shared contract for measurements, timed evidence, one strength, and one priority action.
- [x] Reliable filler events (um/uh and explicit hesitation forms), ordinary “like” excluded unless contextually proven. Do not infer personality, emotional state, monotony, or vocal volume from text timings.
- [x] Server validates model-selected evidence IDs, bounds, section membership and length; numeric labels come from measurements.
- [x] Compact generation bounded to the visible result; deterministic useful fallback on missing provider, malformed output, timeouts, or low-quality evidence. Full writing edits remain available on demand.
- [x] Empty, short, noisy, partial, and already-good takes produce honest states, not obligatory criticism.

### R2. Real recorded-audio analysis

- [x] Analyze actual recording samples for voiced pitch variation and relative energy with timestamped evidence and quality gates.
- [x] Explicit provenance and capture processing settings; abstain when insufficient voicing, clipping, noisy capture, unavailable decoding, or gain control makes a claim unreliable.
- [x] Audio-model benchmark adapter and evaluation fixtures compare identical words with different deliveries; structured audio observations are optional enrichment, never required for timing/filler playback.
- [x] Synthetic fixtures verify signal processing; human annotation protocol and provider-quality results recorded honestly. Do not silently present unvalidated interpretation as established quality.

### R3. Durable progressive processing

- [x] Persist jobs before returning upload success; atomic lease/claim with fencing, bounded retry, recoverable state and scheduled drain independent of a browser remaining open.
- [x] Transcription/measurement/coaching stages persisted independently. Early results readable before prose finishes. Status polling is lightweight and owner-authorized.
- [x] Transactional report delivery and credit accounting; parallel requests cannot spend duplicate credits or publish stale attempts.
- [x] Validate upload ownership/path and immutable session finalization. Server jobs and generated results have service-write authorization.
- [x] Stage timings, failure/retry, output token counts and result-view/retry events; no unnecessary recording contents in logs.
- [x] Preserve reliable batch transcript until streaming finalization, startup offsets and pause handling are demonstrably correct.

### R4. Practice context and comparison

- [x] Persist versioned practice scope, selected goal, and prior-session reference. Validate scope belongs to the recorded script version and source session belongs to the same owner/speech.
- [x] Recorder, transcription, feedback and report all use that scope. Unpracticed sections never count as forgotten.
- [x] Timed evidence opens playback and practice action starts the affected passage, retaining script visibility/memory mode.
- [x] Compare the same scope, script version, goal and sufficient signal; changed versions or incomparable attempts explain why no delta is shown.
- [x] Partial drills cannot qualify as full-speech readiness or clean full runs.

### R5. Shared review experience and demo

- [x] Shared accessible review UI for demo and signed-in reports: brief verdict, strength, one priority, evidence playback, practice action, compact measures; secondary transcript/edits expandable.
- [x] Captured state and local playback immediately on stop; progressive results and recoverable errors preserve recording.
- [x] Clearly labeled pre-analyzed example with playable audio; no model wait or microphone requirement. Real 20–30 second voice trial and retry use the same report.
- [x] Responsive desktop/390px, keyboard/focus, reduced motion, long text, partial/error/loading states verified.

### R6. Verification and delivery

- [x] Baseline and changed unit tests, lint, TypeScript, production build.
- [x] Route integration tests for malformed input, authorization, failure/timeout, partial results, streaming chunks, rate limits, and cancellation.
- [x] Native temporary PostgreSQL integration tests for migration, RLS, leases, concurrent claims, fencing, retry exhaustion, accounting and ownership.
- [x] Browser walkthrough and archived desktop/mobile screenshots, independent initial Arty UI critic, fixes and local recheck. Direct live benchmark comparison and final human visual acceptance remain open; see review archive.
- [x] Controlled local integration and latency measurements; acoustic/provider benchmark evidence with documented limits.
- [x] Requirement-by-requirement completion audit, setup/migration/rollback instructions, and final summary. No requirement marked complete from intent or an unrelated green test.

## Design plan

Surface: private rehearsal review and embedded demo. User: speaker immediately after a vulnerable first take. Single job: make the next useful practice action obvious. First-second feel: calm and specific. Benchmark: Orai's feedback clarity and Linear's interaction polish, expressed in SpeechPrep's established brand.

Palette: white #ffffff canvas, ink #111111 text and primary actions, ash #6d6c6b secondary text, whisper #f4f3ef supporting surface, orange #e8400d only active/evidence emphasis. General Sans working text and UI; retain existing house scale and radii. Layout: one main reading column with a compact evidence player, rather than a manuscript-led report. Signature: hear the exact moment and retry the same passage from one place.

```
Back to speech                          Take / practice scope
One clear verdict
One specific strength

The next thing to practice
Quoted line + short instruction
[Hear 0:18]                    [Practice this passage]

Duration / target     Pace     Fillers     [Recall when relevant]
Previous comparable attempt: one meaningful change

> All moments / transcript / optional script edits
```

## Out of scope

Video/body language, opaque overall speaking scores, pricing changes, new acquisition campaigns, a generalized chat coach, and production release without a reviewable verified result. These do not reduce the approved implementation scope above.

## Work log and evidence

- Plan established before implementation. Baseline installed with frozen lockfile; test run started.
- Subagent audits identified scoped-practice, pipeline and acoustic-data pitfalls; findings incorporated above.

## Completion audit — November 2, 2026

Checked requirements above mean implementation and local evidence exist, not that production or subjective validation passed.

| Area | Delivered evidence | Remaining release gate |
|---|---|---|
| R1 compact coach | Shared versioned parser, bounded selection, measured fallback, anchored on-demand writing edits; synthetic public fixture produced validated live coach output | Human judgment of coaching usefulness |
| R2 audio | Actual PCM pitch/relative level, capture provenance, quality gates, worker cancellation, synthetic tests, real Chromium codecs, opt-in audio-model adapter | Consented speaker annotations, optional provider comparison, real mobile/Safari capture and memory checks |
| R3 processing | 39 native SQL/concurrency/permission checks, owner route tests, checkpoints, fenced leases, transactional debit, quota, recovery, stage metrics | Apply reviewed migration, regenerate types, configure secrets and minute scheduler, hosted Storage/worker smoke |
| R4 practice | Stored version/scope/goal/source, same-passage comparisons, lifecycle guards, saved recording retry and upload hash verification | Authenticated deployed walkthrough |
| R5 review/demo | Shared concise UI, playable example, real short take, staged feedback, error recovery, desktop/mobile and keyboard browser tests | Gracie's copy/design acceptance |
| R6 delivery | Unit/routes/native database/browser tests, TypeScript, lint, production compile, diagnostic live timing, screenshot archive and operations guide | Production p95 and post-migration acceptance are not measured locally |

No production writes, migration, deployment, merge or publication performed. No real-speaker accuracy claim. The original working tree remains untouched. Implementation is in the isolated `codex/rehearsal-coach` worktree.
