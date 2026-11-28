/// <reference lib="webworker" />
/** 피치·템포 변경 워커(위상 보코더) */
import { pitchTempo, type ShiftOptions } from './vocoder';

export type StretchRequest = { channels: Float32Array[]; opts: ShiftOptions };
export type StretchResponse = { type: 'progress'; f: number } | { type: 'done'; channels: Float32Array[]; ms: number } | { type: 'error'; message: string };

const scope = self as unknown as { onmessage: ((e: MessageEvent<StretchRequest>) => void) | null; postMessage(m: StretchResponse, t?: Transferable[]): void };

scope.onmessage = (e) => {
  try {
    const t0 = performance.now();
    let last = 0;
    const out = pitchTempo(e.data.channels, e.data.opts, (f) => {
      const now = performance.now();
      if (now - last > 150) {
        last = now;
        scope.postMessage({ type: 'progress', f });
      }
    });
    scope.postMessage({ type: 'done', channels: out, ms: performance.now() - t0 }, out.map((c) => c.buffer as ArrayBuffer));
  } catch (err) {
    scope.postMessage({ type: 'error', message: err instanceof Error ? err.message : String(err) });
  }
};
