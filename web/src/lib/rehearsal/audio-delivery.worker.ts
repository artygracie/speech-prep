import { analyzeAudioSamples, type AudioCaptureSettings } from "./audio-delivery";

self.onmessage = (event: MessageEvent<{ samples: Float32Array; capture: AudioCaptureSettings }>) => {
  const { samples, capture } = event.data;
  self.postMessage(analyzeAudioSamples(samples, undefined, capture));
};
