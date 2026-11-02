# Recorded audio: implementation and validation

Updated November 2, 2026. This document distinguishes tested measurements from unvalidated coaching interpretation.

## What runs

`analyzeRecording` decodes the finalized recording Blob through `OfflineAudioContext` at 8 kHz. It analyzes the same timeline the user plays back, including MediaRecorder's removal of paused periods. An isolated worker computes YIN pitch estimates and voiced RMS levels. The worker is terminated on timeout, cancellation, or completion. Unsupported codecs/browsers and recordings over the bounded analysis budget return an explicit unavailable result; recording and transcript coaching continue.

`analyzeAudioSamples` uses 50 ms frames at 100 ms spacing. It estimates periodic fundamental frequencies in 65–500 Hz, rejects weak/noisy frames, measures the 10th–90th percentile pitch range in four-second windows, and computes relative voiced level change only when actual capture metadata confirms automatic gain control is off. It does not infer emotion, confidence, personality, or accent quality. The pitch measurement is not a score for speaking ability.

The maximum optional acoustic-analysis span is ten minutes and the browser wrapper bounds compressed input size and worker execution. Longer speeches continue to receive transcript-based timing and filler feedback with vocal analysis explicitly unavailable. Decoding occurs in the browser's native decoder; its in-progress allocation cannot be forcibly interrupted, so compressed size limits are not a hard decoded-memory guarantee. Do not increase these limits without mobile memory tests.

`parseAudioDelivery` accepts only bounded numeric summaries and capture settings, not client-authored coaching text. `audioEvidenceForRehearsal` requires confident timestamped speech overlap before describing a periodic signal as voice. Evidence text is constructed locally from those measurements. This establishes data-shape and plausibility validation, not cryptographic proof that a client supplied genuine measurements. Acoustic metrics never decide authorization, billing, or entitlements.

## Recorded test evidence

`docs/verification/audio-signal-benchmark.json` contains a reproducible local run of four synthetic fixtures: steady pitch, an octave sweep, a known amplitude drop, and silence. All expected signal checks passed. These are synthetic signals, not recordings of speakers. They prove the relevant signal computation responds to frequency/amplitude changes and abstains on silence; they do not prove that real-world vocal coaching is accurate.

Unit tests additionally cover harmonic-rich signals across 70–440 Hz, gain-control suppression, noise/DC/clipping/short takes, invalid samples, bounds and numeric payload tampering, and confident transcript overlap. Browser-adapter tests use controlled decoder and worker doubles to exercise cancellation, late decode, unsupported input, timeout, and cleanup. These doubles are complemented by an actual Chromium 156 browser run (`docs/verification/browser-audio-codecs.json`): the shipped MP3 decoded to 17.518 seconds and a finalized browser MediaRecorder WebM/Opus oscillator recording decoded to 9.9 seconds, with the bundled production worker measuring its 180 Hz tone at approximately 180.03 Hz. A temporary local page imported the production analyzer, generated a 0.2-gain oscillator through MediaStreamDestination and MediaRecorder, and saved the results through Playwright. The page was removed afterward. This verifies Chrome decoding, resampling, transfer, and worker bundling; it does not establish Safari/AAC support or human coaching quality.

Reproduce from `web/`:

```sh
pnpm exec vitest run src/lib/rehearsal/audio-delivery.test.ts src/lib/rehearsal/analyze-recording.test.ts src/lib/rehearsal/analyze.test.ts src/lib/rehearsal/coach.test.ts
node scripts/audio-benchmark/run.mjs --fixtures /tmp/speechprep-audio-benchmark
node scripts/audio-benchmark/run.mjs --manifest /tmp/speechprep-audio-benchmark/manifest.json --out ../docs/verification/audio-signal-benchmark.json
```

The benchmark imports a transpilation of the production `audio-delivery.ts` module; it does not implement a second measurement algorithm. The included WAV reader deliberately accepts only mono PCM16 at 8 kHz. Convert other formats with a proper resampling decoder before evaluating.

## Optional audio-model benchmark

The offline CLI also supports Gemini `generateContent` with inline WAV input. It requires an explicit model name and `--allow-upload` so an offline evaluation cannot silently transmit recordings. `GEMINI_API_KEY` is read from the environment and is never logged or placed in the request URL.

```sh
node scripts/audio-benchmark/run.mjs --manifest /path/to/consented-manifest.json --out /path/to/results.json --model MODEL_ID --allow-upload
```

Each manifest uses `version: 1`, a `provenance` of `purpose-recorded` or `consented-human`, and a `recordings` array. Each recording has `id`, `audio` (relative WAV path), actual `capture` settings, optional numeric `expected` signal ranges, and optional human `annotation`. Provider output contains at most two bounded timestamped pitch/energy observations, a short exercise, elapsed milliseconds, and provider token usage. Unsupported judgments or out-of-range timestamps are rejected. Provider errors are recorded without raw response bodies. Cost must be computed using the evaluated model's current prices; no dollar figure is inferred from token counts alone.

The script never automatically sets `humanCoachingValidated` true. Provider availability is not a passing coaching benchmark.

## Human validation gate

Before expanding claims beyond neutral measured pitch/level observations:

1. Record the same passage in natural, deliberately narrow-pitch, varied-emphasis, and fading-ending deliveries. Include intentional pauses and ordinary uses of “like.” Use consenting speakers with varied voices, accents, phones and laptop microphones. Capture actual processing settings.
2. Have two reviewers independently mark audible changes and time spans without seeing algorithm/model output. Separate change detection from whether the suggested exercise is useful.
3. Include silent/noisy/clipped takes and microphone movement as abstention cases. A level change must not be interpreted as intentional vocal behavior when microphone movement explains it.
4. Pre-register acceptance criteria: at least 90% precision for surfaced change observations, at least 90% abstention on unusable recordings, at least 80% reviewer agreement that the selected exercise is relevant, and no unsupported emotion/personality claims. Review disagreements and subgroup errors; aggregate accuracy must not hide recurring errors for one voice/device group.
5. Measure end-to-end latency on supported desktop/mobile browsers and ordinary networks. Sample size and duration buckets must accompany percentiles. Synthetic CPU timing is not an end-to-end latency percentile.

Current gap: no consented human annotations or live-provider benchmark has been run in this implementation pass. Safari/AAC decoding, mobile memory behavior, and microphone-device integration still require validation. Do not describe the subjective quality gate as passed until its results are attached.

## Primary references checked

- [W3C Web Audio: decodeAudioData](https://www.w3.org/TR/webaudio/#dom-baseaudiocontext-decodeaudiodata): complete-file decoding and resampling to the context's sample rate.
- [W3C Media Capture](https://www.w3.org/TR/mediacapture-streams/): actual track settings and audio processing constraints.
- [YIN original paper](https://pubmed.ncbi.nlm.nih.gov/12002874/): fundamental-frequency estimation by normalized difference.
- [Gemini audio input](https://ai.google.dev/gemini-api/docs/generate-content/audio) and [generateContent API](https://ai.google.dev/api/generate-content): inline audio parts and structured response configuration. Model names remain explicit benchmark inputs.

## Alignment resource guard

Exact transcript/script alignment now retains two integer scoring rows and a byte per traceback cell, preserving the legacy diagonal/up/left tie order. A 9,000-word script and take uses about 81 MB of traceback instead of 324 MB. The deterministic 60-minute-equivalent regression (150 words/minute) passed locally in about 1.9 seconds; this is a CPU test, not a production latency measurement. One hundred varied small cases match the original full-grid algorithm exactly. Inputs exceeding 100 million cells fail explicitly before allocation, rather than inventing section recall. This bounds each alignment allocation; the runtime may retain garbage from earlier alignment calls until collection.

## Live compact-coach diagnostic

The opt-in synthetic demo benchmark initially received valid grounded responses wrapped in Markdown JSON fences; strict JSON decoding discarded them and used measured fallback. The parser now accepts one whole fenced JSON document while still rejecting surrounding prose, multiple documents, invented evidence IDs, unsupported claims, and excessive length. After the fix, all three diagnostic calls returned validated coach actions. `docs/verification/live-latency.json` records 0.524–0.848 seconds to transcript measurements and 2.381–3.172 seconds through coaching. These calls exclude upload, durable orchestration, browser acoustics and rendering, and do not establish a percentile or human quality result.

Browser UI follow-up: all six rehearsal walkthroughs also passed in Playwright WebKit 27.2, including native MediaRecorder with a generated stream and processing retry. The test installs its microphone double on the MediaDevices prototype because WebKit does not retain an own-property override on the early navigator.mediaDevices wrapper. This test-harness correction did not require a product change. Real Safari/AAC microphone capture and mobile memory remain separate gates.
