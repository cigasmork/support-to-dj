/// <reference lib="webworker" />
/** 파형만 만드는 가벼운 워커(음량·키 분석은 하지 않는다) */
import { decodeLossless } from './analyze';
import { waveform3, type Waveform } from './waveform';

export type WaveRequest = { id: number; detail: boolean } & (
  | { type: 'file'; name: string; buffer: ArrayBuffer }
  | { type: 'pcm'; sampleRate: number; channels: Float32Array[] }
);
export type WaveResponse =
  | { type: 'done'; id: number; durationSec: number; wave: Waveform; detail?: Waveform }
  /** 직접 디코딩할 수 없는 형식: 브라우저로 풀어서 다시 보내 달라 */
  | { type: 'need-browser-decode'; id: number }
  | { type: 'error'; id: number; message: string };

/** 확대 파형의 1초당 칸 수 */
const DETAIL_PER_SEC = 100;

const scope = self as unknown as { onmessage: ((e: MessageEvent<WaveRequest>) => void) | null; postMessage(m: WaveResponse): void };

scope.onmessage = ({ data: req }) => {
  try {
    let audio: { sampleRate: number; channels: Float32Array[] } | undefined;
    if (req.type === 'pcm') audio = req;
    else {
      try {
        audio = decodeLossless(req.name, new Uint8Array(req.buffer));
      } catch {
        audio = undefined;
      }
      if (!audio) return scope.postMessage({ type: 'need-browser-decode', id: req.id });
    }
    const { sampleRate, channels } = audio;
    const n = channels[0]?.length ?? 0;
    if (!n) throw new Error('소리가 비어 있어요.');
    let mono = channels[0];
    if (channels.length > 1) {
      mono = new Float32Array(n);
      for (const c of channels) for (let i = 0; i < n; i++) mono[i] += c[i] / channels.length;
    }
    scope.postMessage({
      type: 'done',
      id: req.id,
      durationSec: n / sampleRate,
      wave: waveform3(mono, sampleRate),
      detail: req.detail ? waveform3(mono, sampleRate, Math.ceil((n / sampleRate) * DETAIL_PER_SEC)) : undefined,
    });
  } catch (e) {
    scope.postMessage({ type: 'error', id: req.id, message: e instanceof Error ? e.message : String(e) });
  }
};
