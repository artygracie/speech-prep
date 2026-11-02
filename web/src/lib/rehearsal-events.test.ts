import { afterEach, expect, it, vi } from "vitest";
import { trackReviewEvent } from "./rehearsal-events";
afterEach(() => vi.unstubAllGlobals());
it("sends only bounded source and evidence kind", async () => {
  const beacon = vi.fn().mockReturnValue(true);
  vi.stubGlobal("navigator", { sendBeacon: beacon });
  trackReviewEvent("rehearsal_evidence_play", "demo", "pause");
  expect(beacon.mock.calls[0][0]).toBe("/api/t");
  expect(JSON.parse(await (beacon.mock.calls[0][1] as Blob).text())).toEqual({ name: "rehearsal_evidence_play", props: { source: "demo", evidence_kind: "pause" } });
});
it("falls back when beacon declines and swallows network failure", async () => {
  vi.stubGlobal("navigator", { sendBeacon: () => false });
  const fetchMock = vi.fn().mockRejectedValue(new Error("offline")); vi.stubGlobal("fetch", fetchMock);
  expect(() => trackReviewEvent("demo_retry", "demo")).not.toThrow();
  expect(fetchMock).toHaveBeenCalledOnce();
  await Promise.resolve();
});
