/** 음원 파일 → 파형. 이미 분석한 파일이면 저장된 결과의 파형을 쓰고, 아니면 디코딩해서 만든다. */
import { loadAnalysis } from '../store/db';
import type { AnalysisResult } from './analyze';
import { browserDecode, fileKey } from './client';
import type { WaveRequest, WaveResponse } from './wave-worker';
import type { Waveform } from './waveform';

export interface WaveResult {
  durationSec: number;
  wave: Waveform;
  detail?: Waveform;
}
type Body = WaveRequest extends infer R ? (R extends WaveRequest ? Omit<R, 'id'> : never) : never;

/** 브라우저 디코딩은 이 샘플레이트로 줄여서 메모리를 아낀다(고역 띠는 3kHz부터라 충분하다) */
const DECODE_RATE = 22050;

let worker: Worker | undefined;
let nextId = 1;
const waiters = new Map<number, (r: WaveResponse) => void>();

function send(body: Body): Promise<WaveResponse> {
  if (!worker) {
    worker = new Worker(new URL('./wave-worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<WaveResponse>) => {
      waiters.get(e.data.id)?.(e.data);
      waiters.delete(e.data.id);
    };
    // 워커가 죽으면 기다리던 곡을 모두 실패로 돌리고 다음 곡부터 새 워커를 쓴다
    worker.onerror = () => {
      const all = [...waiters];
      waiters.clear();
      worker?.terminate();
      worker = undefined;
      for (const [id, done] of all) done({ type: 'error', id, message: '파형을 만들다가 멈췄어요.' });
    };
  }
  const id = nextId++;
  const transfer: Transferable[] = body.type === 'file' ? [body.buffer] : body.channels.map((c) => c.buffer as ArrayBuffer);
  return new Promise((resolve) => {
    waiters.set(id, resolve);
    worker!.postMessage({ ...body, id }, transfer);
  });
}

export async function waveOf(file: File, detail = false): Promise<WaveResult> {
  if (!detail) {
    const saved = await loadAnalysis<AnalysisResult>(await fileKey(file));
    if (saved?.waveform) return { durationSec: saved.durationSec, wave: saved.waveform };
  }
  let r: WaveResponse | undefined;
  if (/\.(wav|wave|aiff?|aifc|flac)$/i.test(file.name)) r = await send({ type: 'file', detail, name: file.name, buffer: await file.arrayBuffer() });
  if (!r || r.type === 'need-browser-decode') {
    const pcm = await browserDecode(await file.arrayBuffer(), DECODE_RATE);
    r = await send({ type: 'pcm', detail, ...pcm });
  }
  if (r.type !== 'done') throw new Error(r.type === 'error' ? r.message : '이 파일을 풀지 못했어요.');
  return r;
}
