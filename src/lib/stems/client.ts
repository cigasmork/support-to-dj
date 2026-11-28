/**
 * 스템 분리(메인 스레드 쪽): 파일 → 44.1kHz 스테레오 → 워커(Spleeter) → 스템.
 * 디코딩은 오디오 분석과 같은 길(무손실은 우리 디코더, 나머지는 브라우저)로 하고, 리샘플은 OfflineAudioContext로.
 */
import { decodeLossless, sniffSampleRate } from '../audio/analyze';
import { loadModel, type ModelInfo } from './models';
import { SPLEETER_RATE } from './spleeter';
import type { StemRequest, StemResponse } from './worker';

/** 파일 → 원하는 샘플레이트의 스테레오 float(리샘플은 브라우저 오디오 엔진) */
export async function decodeTo(file: File, targetRate: number): Promise<[Float32Array, Float32Array]> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let rate: number;
  let channels: Float32Array[];
  let lossless: ReturnType<typeof decodeLossless>;
  try {
    lossless = decodeLossless(file.name, bytes);
  } catch {
    lossless = undefined;
  }
  if (lossless) {
    rate = lossless.sampleRate;
    channels = lossless.channels;
  } else {
    const ctx = new OfflineAudioContext(2, 1, sniffSampleRate(bytes) ?? targetRate);
    const ab = await ctx.decodeAudioData(bytes.buffer.slice(0));
    rate = ab.sampleRate;
    channels = Array.from({ length: ab.numberOfChannels }, (_, i) => ab.getChannelData(i));
  }
  return resampleStereo(channels[0], channels[1] ?? channels[0], rate, targetRate);
}

/** 스테레오 float 리샘플(OfflineAudioContext) */
export async function resampleStereo(L: Float32Array, R: Float32Array, rate: number, targetRate: number): Promise<[Float32Array, Float32Array]> {
  if (rate === targetRate) return [L.slice(), R.slice()];
  const len = Math.ceil((L.length * targetRate) / rate);
  const off = new OfflineAudioContext(2, len, targetRate);
  const buf = off.createBuffer(2, L.length, rate);
  buf.copyToChannel(L as Float32Array<ArrayBuffer>, 0);
  buf.copyToChannel(R as Float32Array<ArrayBuffer>, 1);
  const src = off.createBufferSource();
  src.buffer = buf;
  src.connect(off.destination);
  src.start();
  const out = await off.startRendering();
  return [out.getChannelData(0).slice(), out.getChannelData(1).slice()];
}

/** 파일 → 44.1kHz 스테레오 float(Spleeter 입력) */
export const decodeForStems = (file: File) => decodeTo(file, SPLEETER_RATE);

export interface StemResult {
  stems: Float32Array[][];
  backend: 'webgpu' | 'wasm';
  threads: number;
  ms: number;
}

/** 모델을 한 번 올려 두고 여러 곡에 쓴다 */
export class StemSeparator {
  private worker?: Worker;
  private ready?: Promise<{ backend: 'webgpu' | 'wasm'; threads: number }>;

  constructor(private model: ModelInfo) {}

  private call(req: StemRequest, transfer: Transferable[] = [], onProgress?: (d: number, t: number) => void): Promise<StemResponse> {
    return new Promise((resolve, reject) => {
      const w = this.worker!;
      w.onmessage = (e: MessageEvent<StemResponse>) => {
        const m = e.data;
        if (m.type === 'log') console.debug('[stems]', m.message);
        else if (m.type === 'progress') onProgress?.(m.done, m.total);
        else if (m.type === 'error') reject(new Error(m.message));
        else resolve(m);
      };
      w.onerror = (e) => reject(new Error(e.message || '워커 오류'));
      w.postMessage(req, transfer);
    });
  }

  /** 모델 받기(필요하면) + 워커에 올리기 */
  prepare(onDownload?: (f: number) => void, opts: { threads?: number; preferGpu?: boolean } = {}): Promise<{ backend: 'webgpu' | 'wasm'; threads: number }> {
    this.ready ??= (async () => {
      const models = await loadModel(this.model, onDownload);
      this.worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
      const r = await this.call({ type: 'init', models, preferGpu: opts.preferGpu ?? true, threads: opts.threads }, Object.values(models));
      if (r.type !== 'ready') throw new Error('모델을 올리지 못했어요.');
      return { backend: r.backend, threads: r.threads };
    })().catch((e) => {
      this.ready = undefined;
      this.dispose();
      throw e;
    });
    return this.ready;
  }

  async separate(left: Float32Array, right: Float32Array, onProgress?: (done: number, total: number) => void): Promise<StemResult> {
    const info = await this.prepare();
    const r = await this.call({ type: 'separate', left, right }, [left.buffer as ArrayBuffer, right.buffer as ArrayBuffer], onProgress);
    if (r.type !== 'done') throw new Error('분리에 실패했어요.');
    return { stems: r.stems, ms: r.ms, ...info };
  }

  /** 진행 중인 분리를 멈추고 워커를 닫는다(다시 쓰려면 prepare부터) */
  dispose() {
    this.worker?.terminate();
    this.worker = undefined;
    this.ready = undefined;
  }
}
