import { test, expect } from "vitest";
import { readFile, writeFile } from "node:fs/promises";
import { transcribeBuffer } from "../deepgram";
import { analyzeRehearsal } from "./analyze";
import { generateCompactFeedback } from "./coach";
import { SAMPLE_SECTIONS } from "../demo-sample";

// Explicit opt-in: uploads only the checked-in synthesized demo, incurs vendor usage.
test.skipIf(process.env.REHEARSAL_LIVE_BENCHMARK !== "1")("measure real transcription and compact coaching on the public fixture", async () => {
  expect(process.env.DEEPGRAM_API_KEY).toBeTruthy();
  expect(process.env.ANTHROPIC_API_KEY).toBeTruthy();
  const file = await readFile("public/demo/example.mp3");
  const runs = [];
  for (let i = 0; i < 3; i++) {
    const start = performance.now();
    const { words } = await transcribeBuffer(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength), "audio/mpeg", { timeoutMs: 30_000 });
    const analysis = analyzeRehearsal({ sections: SAMPLE_SECTIONS.map((s, position) => ({ id: `demo-${position}`, name: s.name, body: s.body, position, targetSeconds: s.target_seconds })), words, mode: "with-script", goal: "fillers" });
    const metricsMs = Math.round(performance.now() - start);
    const coach = await generateCompactFeedback(analysis);
    runs.push({ metricsMs, completeMs: Math.round(performance.now() - start), wordCount: words.length, fillerCount: analysis.fillerCount, origin: coach.feedback.origin, model: coach.model, outputTokens: coach.outputTokens });
    expect(words.length).toBeGreaterThan(10);
  }
  await writeFile("../docs/verification/live-latency.json", JSON.stringify({ measuredAt: new Date().toISOString(), fixture: "public/demo/example.mp3", provenance: "synthesized public demo audio", scope: "direct production transcription, measurement and coaching functions; excludes upload, hosted queue, client audio analysis and network render", limitations: "Three diagnostic runs, not a p95 or human quality benchmark.", runs }, null, 2) + "\n");
}, 120_000);
