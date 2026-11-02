import { test, expect, type Page } from "@playwright/test";
import { exampleReview } from "../src/lib/rehearsal/demo-example";

test.beforeEach(async ({ page }) => {
  // Development tooling is not part of the product screenshots.
  await page.addInitScript(() => {
    addEventListener("DOMContentLoaded", () => {
      const style = document.createElement("style"); style.textContent = "nextjs-portal { display: none !important; }"; document.head.append(style);
    });
  });
});

async function fakeMicrophone(page: Page) {
  await page.addInitScript(() => {
    // Exercise native MediaRecorder with generated sound; never request a real mic.
    Object.defineProperty(Object.getPrototypeOf(navigator.mediaDevices), "getUserMedia", { value: async () => {
      const context = new AudioContext();
      const oscillator = context.createOscillator();
      const destination = context.createMediaStreamDestination();
      oscillator.connect(destination); oscillator.start();
      destination.stream.getTracks()[0].addEventListener("ended", () => void context.close());
      return destination.stream;
    } });
  });
}

test("example is immediate, playable, and keyboard explorable", async ({ page }) => {
  let modelRequests = 0;
  await page.route("**/api/demo/report", () => { modelRequests++; });
  await page.goto("/demo");
  await expect(page.getByText("A pre-analyzed example", { exact: false })).toBeVisible();
  await expect(page.getByRole("region", { name: "One thing to practice" })).toBeVisible();
  const audio = page.getByLabel("Rehearsal recording");
  await expect.poll(() => audio.evaluate((el: HTMLAudioElement) => el.readyState)).toBeGreaterThan(0);
  await page.getByRole("button", { name: /Hear this moment/ }).click();
  await expect.poll(() => audio.evaluate((el: HTMLAudioElement) => el.currentTime)).toBeGreaterThan(0);
  const details = page.getByText("Explore the moments and transcript", { exact: true });
  await details.focus(); await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "What we heard" })).toBeVisible();
  expect(modelRequests).toBe(0);
});

test("mobile example and voice view fit the viewport", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/demo");
  await expect(page.getByRole("button", { name: "Try your voice" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: `../docs/verification/${testInfo.project.name}/demo-mobile.png`, fullPage: true });
  await page.getByRole("button", { name: "Try your voice" }).click();
  await expect(page.getByRole("button", { name: /Start reading/ })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("microphone denial explains recovery and keeps the example available", async ({ page }, testInfo) => {
  await page.addInitScript(() => Object.defineProperty(Object.getPrototypeOf(navigator.mediaDevices), "getUserMedia", { value: async () => { throw new DOMException("Denied", "NotAllowedError"); } }));
  await page.goto("/demo");
  await page.getByRole("button", { name: "Try your voice" }).click();
  await page.getByRole("button", { name: /Start reading/ }).click();
  await expect(page.getByRole("region", { name: "Try a SpeechPrep rehearsal" }).getByRole("alert")).toContainText("Microphone access is off");
  await page.screenshot({ path: `../docs/verification/${testInfo.project.name}/demo-permission.png`, fullPage: true });
  await page.getByRole("button", { name: "See an example" }).click();
  await expect(page.getByLabel("Rehearsal recording")).toBeVisible();
});

test("captured audio survives processing failure and retries without recording again", async ({ page }, testInfo) => {
  await fakeMicrophone(page);
  let requests = 0;
  await page.route("**/api/demo/report", async (route) => {
    requests++;
    if (requests === 1) await route.fulfill({ status: 503, json: { message: "Processing is temporarily unavailable." } });
    else await route.fulfill({ contentType: "application/x-ndjson", body: JSON.stringify({ type: "metrics", review: { ...exampleReview, feedback: null } }) + "\n" + JSON.stringify({ type: "complete", review: exampleReview }) + "\n" });
  });
  await page.goto("/demo");
  await page.getByRole("button", { name: "Try your voice" }).click();
  await page.getByRole("button", { name: /Start reading/ }).click();
  await expect(page.getByRole("status")).toContainText("Recording");
  await page.waitForTimeout(1300); // Native encoder must emit a nonempty finalized blob.
  await page.getByRole("button", { name: "Stop and hear how it went" }).click();
  const audio = page.getByLabel("Your captured recording");
  await expect(audio).toBeVisible();
  const savedUrl = await audio.getAttribute("src");
  await expect(page.getByRole("region", { name: "Try a SpeechPrep rehearsal" }).getByRole("alert")).toContainText("temporarily unavailable");
  await page.screenshot({ path: `../docs/verification/${testInfo.project.name}/demo-error.png`, fullPage: true });
  await page.getByRole("button", { name: "Process this recording again" }).click();
  await expect(page.getByRole("heading", { name: exampleReview.feedback!.verdict, exact: true })).toBeVisible();
  await expect(page.getByLabel("Rehearsal recording")).toHaveAttribute("src", savedUrl!);
  expect(requests).toBe(2);
  await page.screenshot({ path: `../docs/verification/${testInfo.project.name}/demo-recovered.png`, fullPage: true });
});

test("measurements arrive before coaching and the practice action waits for completion", async ({ page }, testInfo) => {
  await fakeMicrophone(page);
  await page.addInitScript(({ review }) => {
    const originalFetch = window.fetch.bind(window);
    window.fetch = async (...args) => {
      if (args[0] !== "/api/demo/report") return originalFetch(...args);
      const encoder = new TextEncoder();
      return new Response(new ReadableStream({
        start(controller) {
          controller.enqueue(encoder.encode(JSON.stringify({ type: "metrics", review: { ...review, feedback: null } }) + "\n"));
          setTimeout(() => { controller.enqueue(encoder.encode(JSON.stringify({ type: "complete", review }) + "\n")); controller.close(); }, 2500);
        },
      }), { headers: { "content-type": "application/x-ndjson" } });
    };
  }, { review: exampleReview });
  await page.goto("/demo");
  await page.getByRole("button", { name: "Try your voice" }).click();
  await page.getByRole("button", { name: /Start reading/ }).click();
  await expect(page.getByRole("status")).toContainText("Recording");
  await page.screenshot({ path: `../docs/verification/${testInfo.project.name}/demo-recording.png`, fullPage: true });
  await page.waitForTimeout(1300);
  await page.getByRole("button", { name: "Stop and hear how it went" }).click();
  await expect(page.getByText("Your measurements are ready.", { exact: false })).toBeVisible();
  await expect(page.getByRole("button", { name: /Practice this section/ })).toBeDisabled();
  await expect(page.getByLabel("Rehearsal recording")).toBeVisible();
  await page.screenshot({ path: `../docs/verification/${testInfo.project.name}/demo-progressive.png`, fullPage: true });
  await expect(page.getByRole("button", { name: /Practice this section/ })).toBeEnabled();
});

test("desktop review screenshot", async ({ page }, testInfo) => {
  await page.goto("/demo");
  await expect(page.getByLabel("Rehearsal recording")).toBeVisible();
  await page.screenshot({ path: `../docs/verification/${testInfo.project.name}/demo-desktop.png`, fullPage: true });
});
