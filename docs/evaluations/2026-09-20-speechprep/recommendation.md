# SpeechPrep product and engineering assessment

September 20, 2026. Recommendation for Gracie's review; no product changes or deployment performed.

## Recommendation

Make SpeechPrep an event-focused rehearsal coach whose core loop is **record → hear the moment → try one change → compare**. A successful session ends with the speaker knowing what to practice and wanting to do it immediately.

Keep the script, event date, sections, recording, playback, and rehearsal history. Rebuild the result contract and its presentation around audible evidence and one next action. This is a focused evolution of the existing product, not a platform rewrite. Shorter prompts alone will not solve it: the system currently generates an editorial report, and the user is asked to translate that report into practice.

Prioritize people preparing one meaningful speech, especially wedding speeches, consistent with the live site's positioning and Event Pass. Treat this as a product recommendation, not a finding about which customer segment converts best; acquisition and revenue were not audited. Keep writing assistance as an entry path and script editing as an available tool. Give delivery practice the primary role.

## Evidence and limits

- Inspected the live desktop landing page at https://www.speechprep.ai/ and its demo entry surface.
- Refreshed Git remote references. `origin/main` is `8f9e170`, September 16. The exact production deployment SHA was not independently verified.
- Inspected the main-branch demo, transcription, coach, report, recorder, and recovery paths.
- Compared main with the current `debrief-integration` checkout and September 17 `claude/landing-hero-polish` work. The decision-oriented debrief is not an ancestor of main. The landing branch contains newer brief-output and timing instrumentation changes; these should not be described as shipped based on local branch presence.
- Sent one synthetic reading of the public demo script to the public demo report endpoint. No microphone or private recordings were used. The request carries `anon_id=product-audit-20260920-synthetic`, so exclude it from product funnel analysis. This created ordinary demo telemetry, not a saved speech.
- No signed-in customer session, production logs, cohort analytics, human acoustic benchmark, mobile recording flow, or latency distribution was tested.

### Controlled live result

151-word public script, synthesized locally; 45.673 seconds of mono 16 kHz WAV audio. HTTP 200; time to first byte 29.178 seconds; response completed at 29.179 seconds. This includes request transfer and server work, excludes recording time, and is one API request rather than a browser end-to-end benchmark. Different audio formats, networks, and traffic conditions can change the result.

The response used 1,359 output tokens and returned five suggested edits. The demo source does not render those edits or its summary/positive section notes. It nevertheless waits for the complete report. The response mentioned a “WPM variance ratio of 0.02,” leaked internal section names such as `demo-2`, and characterized delivery as flat from timing statistics. Its headline said every section was 30–40% short, while its own first-section metrics showed 15.2 seconds against a 20-second target: 24% short. These are concrete examples of unnecessary generation, technical language, unsupported interpretation, and model-generated arithmetic drifting from measurements.

Raw response and timing are in `demo-response.json` and `demo-measurement.json`. Main-branch source pointers are in `source-evidence.md`.

## Diagnosis

### 1. Filler detection exists but is not a dependable visible feature

Deepgram calls request `filler_words=true`, and alignment computes filler counts. In the main report, filler counts are read but are not passed into the manuscript's displayed section data. The demo also receives counts without displaying them. A user can therefore reasonably experience the feature as absent.

The local classifier also marks every token equal to “like” as a filler despite a comment implying contextual treatment. “I like Tom” should not be a speaking fault. Prioritize reliable um/uh detection, then evaluate contextual discourse markers separately. Show occurrences and playable evidence, not just a total or an instruction to eliminate every filler.

### 2. Tone is not being measured

The coach receives script, transcript, word timestamps, timing-derived features, and user tags. It does not receive the recording. Its `AudioSignal` type contains timing-derived signals, not pitch or vocal intensity.

The prompt explicitly associates low speaking-rate variation with possible monotone delivery. That is an invalid substitute for measuring vocal variation. Likewise, a long pause alone does not prove forgetting, and one take cannot establish that someone stumbles on the same phrase every time. Remove these overclaims before adding more tone language.

### 3. The output contract creates verbosity

The coach is asked for a headline, summary, multiple fields for every section, and up to five edits. These overlap. Main's report leads with coaching prose, then an annotated manuscript and adjustment rail. This rewards exhaustive commentary and editing rather than a clear next rehearsal.

The demo already attempts a compact display, but selects a section by coarse severity rather than requesting one coherent recommendation. Hiding a large report does not remove generation cost or guarantee that the visible headline and action agree.

### 4. Useful results are held behind the slowest work

The demo serially uploads, transcribes, aligns, calls Sonnet for a full report, records telemetry, and returns one JSON response. Live transcription exists, but the canonical report transcribes the recording again after stop. Main's signed-in UI also gates timing badges and much of the report on both transcript and coach completion.

The authenticated pipeline adds reliability risks: a fire-and-forget kickoff with a two-second request timeout, recovery calls from the report page, and polling every three seconds. A report-exists check prevents completed duplicates but is not an atomic claim on in-flight work; simultaneous callers can still start duplicate model calls. These are code-level risks, not a measured explanation for a particular customer's delay.

## Proposed experience

### Prepare

Ask for the speech, occasion, target duration, and optionally the date. Remember these. Offer help writing when needed, but get an existing script into rehearsal quickly.

Use understandable practice intentions: delivery, memory, or a selected passage. Keep the core report structure consistent across them. Script visibility is a recording preference; it should not decide whether delivery feedback is available.

### Record

Show a calm script or cue view, elapsed time, and microphone health. Put pace nudges behind an option. Avoid a stream of live criticisms or red flags while someone is trying to perform. Preserve a useful recording if transcription or analysis fails.

### Review

First screen: roughly 60–90 words of coaching, excluding compact metric labels.

1. One short verdict tied to the chosen goal.
2. One specific success worth preserving.
3. One priority change with a quoted line and a playable timestamp.
4. A primary button to practice the affected passage.

Below that: duration versus the user's target, pace, and fillers, with recall added for memory practice. Expandable details contain additional moments, transcript, section analysis, and optional script edits. Do not make a redlined manuscript the default reading task.

Illustrative presentation, not an observed user result:

> **Give the joke a moment to land.**
>
> Your opening was easy to follow. After “I did not,” leave a beat before the butter-knife story.
>
> **Hear this moment · 0:18**   **Practice these two lines**
>
> 1:08 / 1:10 target · 146 words/min · 4 fillers

Every material coaching observation needs evidence the user can inspect. Prefer “your volume drops on the last phrase” to “you lack confidence.” Permit “nothing urgent to change” and “audio too unclear to judge.” Do not manufacture a criticism because a schema requires one.

### Retry and compare

Start a 15–30-second passage drill from the recommendation. Keep the chosen focus across the next attempt. Compare the same passage and measure: was the pause added, did the filler cluster shrink, was the closing line easier to hear? Offer full rehearsal afterward. A changed script or practice scope must be visible in comparisons.

A practical product advantage is continuity across attempts and preparation for a specific event. Generic filler counts and speech scores are already marketed by competitors; adding them alone is insufficient differentiation.

## Measurement and model architecture

Use three distinct evidence layers:

| Layer | Responsibility | Output |
| --- | --- | --- |
| Speech recognition and timing | Timestamped words, filler events, pace, pauses, coverage | Measurements with source and confidence |
| Audio analysis | Pitch variation, relative loudness changes, emphasis and audible delivery moments | Time-bounded observations; may abstain |
| Coaching selection | Choose the most useful next action for this speech and this practice goal | One brief evidence-backed recommendation |

Retain Deepgram initially. Audit known filler fixtures rather than replacing recognition reflexively. For tone, benchmark an audio-capable model such as Gemini against lightweight acoustic analysis and human judgments. Gemini's documented audio input makes it a candidate, not proof of coaching accuracy or speed. Avoid chaining a large audio report into another large text report: produce bounded observations and use one small selection/writing step, or have the audio model produce the compact result if the benchmark supports it.

Measure pitch only in voiced regions and compare within the speaker's take or comparable attempts. Assess loudness cautiously: the current recorder enables automatic gain control and noise suppression, which can distort amplitude comparisons. Different microphones and room noise must not become claims about confidence, sincerity, personality, or accent quality. Treat emotional intent as user-provided context. Keep “zero fillers” from becoming the goal of natural speaking.

Store observations as structured events with type, start/end time, evidence source, confidence, section association, and comparable measured value. Store coaching separately as verdict, one strength, one priority, evidence IDs, and practice target. Version the analysis and prompt. Counts, percentages, labels, and timestamps should come from validated data, not model arithmetic.

## Speed and reliability

After stop, immediately show that the take was captured and make local playback available. Release validated transcript-based metrics as soon as ready, independently of prose. Run audio analysis alongside transcription where feasible. Generate only the compact recommendation required by the initial view; generate optional deeper analysis on demand.

Reusing finalized streaming words may remove repeated work, but the current hook is not ready to serve as a canonical transcript. Finalization, tail-word draining, reconnects, duplicates, completeness, and source integrity need verification. Preserve batch transcription as a fallback. Do not trust client-supplied final words as authoritative merely because they arrived in a request.

For saved sessions, use durable jobs with an atomic work claim, persisted progress, bounded retries, and separate transcript/metrics/coaching completion states. Closing the report page should not stop processing. Replace full-page polling with a small status subscription or lightweight polling. A tone-analysis failure should still leave timing, fillers, playback, and practice usable.

Instrument upload, queue time, transcription, alignment, audio analysis, model generation, persistence, and UI receipt. Track input duration, output tokens, failure/retry counts, and cost per completed rehearsal without logging speech content unnecessarily.

Proposed launch targets, not measured current capability:

| Experience | Target |
| --- | --- |
| Fixed sample preview | No model wait; interaction ready within about 1 second after assets load |
| Demo after stop | Captured state/playback immediately; validated basic results within 3 seconds p95; concise recommendation within 10 seconds p95 |
| Paid 1–5-minute take after stop | First useful result within 5 seconds p95; concise recommendation within 15 seconds p95 |

Validate targets on supported mobile and desktop browsers and ordinary networks, including upload time. Set separate budgets for longer recordings; a 60-minute recording is not comparable to a short toast. Until the streaming path supports these goals, show honest staged completion rather than promising an unmeasured countdown. Use the 29.2-second result as a baseline observation, not a percentile.

## Demo recommendation

Offer two routes:

- **See an example:** a clearly labeled pre-analyzed recording, immediate result, and playable before/after evidence. No microphone required. Use the real report component with fixed sample data.
- **Try your voice:** a 20–30-second excerpt with one delivery goal, followed by the same compact report and a short retry. A complete 70-second speech is too much commitment before the visitor has experienced the payoff.

The live page currently offers a generic promise and asks the visitor to begin reading before showing their result. Make the useful outcome understandable before asking for microphone access. Retain its clean visual identity; concentrate design work on the recording and feedback interaction.

Keep the sample honest: identify prerecorded results, do not simulate personal analysis, and do not show mocked tone capability as live. Reconcile the newer landing branch's brief mode and recorder fixes before duplicating that work. Short output is an interim improvement, not the full architectural solution.

## Delivery order and acceptance

1. **Establish truth and remove friction.** Verify production revision, instrument stage timing, fix filler presentation/context handling, remove unsupported tone claims and technical IDs, introduce the compact result contract, and add the immediate sample preview. Test actual human recordings with known fillers, pauses, and normal uses of “like.”
2. **Complete the practice loop.** Shared demo/app review component, evidence playback, targeted retry, comparison to the previous comparable attempt, progressive results, and reliable background processing. Reuse the isolated debrief components where useful; do not wholesale merge an old branch without reconciling current main.
3. **Add validated vocal coaching.** Benchmark audio analysis on consented or purpose-made recordings, including the same words delivered with different pitch/emphasis. Include different voices, accents, devices, noise conditions, intentional pauses, and weak signals. Blindly compare against human annotations. Define precision and abstention criteria before selecting a provider; release tone feedback only if it adds credible, actionable observations within the latency budget.

Do not expand acquisition spend until the core loop passes reliability and usefulness checks. This is a sequencing recommendation, not a change to any active campaign. Do not expand into video/body-language analysis, a broad coaching chatbot, or an opaque overall score in this cycle.

The strongest outcome measure is the share of users who make a second focused attempt and improve the selected issue. Track record → useful feedback → evidence playback → retry, plus latency/failure percentiles, brief helpfulness feedback, and activated-to-paid conversion. Normalize comparisons for duration, scope, script version, and signal confidence. Event preparation has a natural end; retention forever is not its success criterion.

Before implementation, Gracie's decision is whether to adopt this event-focused, audio-evidenced practice loop as the next release direction. Final UI/copy and voice-coaching quality thresholds remain review points. Keep the current Event Pass pricing while fixing value delivery; revisit pricing with conversion evidence.

## External primary sources checked

- [Deepgram filler-word documentation](https://developers.deepgram.com/docs/filler-words): filler preservation must be enabled; without it, common um/uh tokens are stripped. The code already enables it.
- [Gemini audio understanding](https://ai.google.dev/gemini-api/docs/audio): supports audio input and structured analysis. This establishes feasibility for a benchmark, not accuracy in SpeechPrep.
- [Orai product](https://orai.com/product/): markets filler, pace, clarity, and energy feedback. Vendor claims establish category expectations, not independently measured performance.
- [Yoodli public-speaking product](https://yoodli.ai/use-cases/public-speaking): markets rehearsal reports, pace/filler feedback, and repeated practice. Same limitation applies.
