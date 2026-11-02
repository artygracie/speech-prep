import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
vi.mock("react", () => ({
  useRef: (current: unknown) => ({ current }),
  useCallback: (callback: unknown) => callback,
  useEffect: (callback: () => unknown) => { callback(); },
  useState: (value: unknown) => [value, vi.fn()],
}));
vi.mock("@/lib/supabase/client", () => ({ createClient: vi.fn() }));
import { useStreamingTranscription } from "./use-streaming-transcription";

class Socket extends EventTarget {
  static OPEN = 1;
  static all: Socket[] = [];
  readyState = 0;
  send = vi.fn();
  constructor() { super(); Socket.all.push(this); }
  open() { this.readyState = 1; this.dispatchEvent(new Event("open")); }
  close() { this.readyState = 3; this.dispatchEvent(new Event("close")); }
  words() { this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify({
    type: "Results", is_final: true, channel: { alternatives: [{ words: [{ word: "hello", start: 0, end: .2, confidence: .9 }] }] },
  }) })); }
}
class Context {
  static all: Context[] = [];
  audioWorklet = { addModule: vi.fn().mockResolvedValue(undefined) };
  close = vi.fn().mockResolvedValue(undefined);
  createMediaStreamSource = () => ({ connect: vi.fn(), disconnect: vi.fn() });
  constructor() { Context.all.push(this); }
}
class Worklet {
  static all: Worklet[] = [];
  port = { onmessage: null as null | ((event: { data: ArrayBuffer }) => void) };
  disconnect = vi.fn();
  constructor() { Worklet.all.push(this); }
}
const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
beforeEach(() => {
  Socket.all = []; Context.all = []; Worklet.all = [];
  vi.stubGlobal("WebSocket", Socket); vi.stubGlobal("AudioContext", Context); vi.stubGlobal("AudioWorkletNode", Worklet);
});
afterEach(() => vi.unstubAllGlobals());
describe("provisional caption lifecycle", () => {
  it("does not resurrect a session stopped while acquiring its token", async () => {
    let release!: (value: { token: string }) => void;
    const hook = useStreamingTranscription({ onWord: vi.fn(), getToken: () => new Promise((r) => { release = r; }) });
    const pending = hook.start({} as MediaStream);
    hook.stop(); release({ token: "test" }); await pending;
    expect(Socket.all).toHaveLength(0); expect(Context.all).toHaveLength(0);
  });
  it("cancels an in-flight socket handshake on stop", async () => {
    const hook = useStreamingTranscription({ onWord: vi.fn(), getToken: async () => ({ token: "test" }) });
    const pending = hook.start({} as MediaStream); await flush();
    hook.stop(); await pending;
    expect(Socket.all[0].readyState).toBe(3); expect(Context.all).toHaveLength(0);
  });
  it("reattaches caption callbacks and advances the PCM clock after reconnect", async () => {
    const onWord = vi.fn(); const onConnectionLost = vi.fn();
    const hook = useStreamingTranscription({ onWord, onConnectionLost, getToken: async () => ({ token: "test" }) });
    const pending = hook.start({} as MediaStream); await flush();
    Socket.all[0].open(); await pending;
    Worklet.all[0].port.onmessage?.({ data: new ArrayBuffer(32000) });
    Socket.all[0].words(); Socket.all[0].close(); await flush();
    Worklet.all[0].port.onmessage?.({ data: new ArrayBuffer(32000) });
    Socket.all[1].open(); await flush(); Socket.all[1].words(); Socket.all[0].words();
    expect(onWord).toHaveBeenCalledTimes(2);
    expect(onWord.mock.calls[1][0]).toMatchObject({ startMs: 2000, endMs: 2200 });
    expect(onConnectionLost).toHaveBeenCalledTimes(1);
    hook.stop(); expect(Context.all[0].close).toHaveBeenCalledOnce();
  });
});
