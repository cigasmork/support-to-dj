/**
 * 오디오 분석 대기열(메인 스레드 쪽).
 * - 무손실(WAV·AIFF·FLAC)은 바이트째 워커로 보내 워커가 디코딩한다.
 * - 그 밖(MP3·AAC·OGG·ALAC)은 워커가 "브라우저 디코딩 필요"라고 답하면 여기서 OfflineAudioContext로 풀어서
 *   float 채널만 다시 보낸다(원래 샘플레이트를 헤더에서 읽어 리샘플을 피한다).
 * - 결과는 파일 지문(크기 + 앞뒤 1MB SHA-256)으로 저장해서 같은 파일은 다시 분석하지 않는다.
 */
import { loadAnalysis, saveAnalysis } from '../store/db';
import { ANALYSIS_VERSION, sniffSampleRate, type AnalysisResult } from './analyze';
import type { AnalyzeRequest, AnalyzeResponse } from './worker';

export type Stage = 'queued' | 'hash' | 'decode' | 'loudness' | 'spectrum' | 'rhythm' | 'done' | 'error' | 'cached';

export const STAGE_LABEL: Record<Stage, string> = {
  queued: '대기',
  hash: '파일 확인',
  decode: '디코딩',
  loudness: '음량 측정',
  spectrum: '스펙트럼',
  rhythm: 'BPM·키',
  done: '완료',
  error: '실패',
  cached: '저장된 결과',
};

const MB = 1024 * 1024;

/** 파일 지문: 크기 + 앞뒤 1MB의 SHA-256 */
export async function fileKey(file: File): Promise<string> {
  const head = new Uint8Array(await file.slice(0, MB).arrayBuffer());
  const tail = file.size > 2 * MB ? new Uint8Array(await file.slice(file.size - MB).arrayBuffer()) : new Uint8Array();
  const buf = new Uint8Array(head.length + tail.length + 8);
  buf.set(head);
  buf.set(tail, head.length);
  new DataView(buf.buffer).setFloat64(head.length + tail.length, file.size);
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', buf));
  return `${file.size}-${Array.from(d.subarray(0, 12), (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

/** rate를 주면 그 샘플레이트로 줄여서 푼다 */
export async function browserDecode(buffer: ArrayBuffer, rate = sniffSampleRate(new Uint8Array(buffer)) ?? 44100): Promise<{ sampleRate: number; channels: Float32Array[] }> {
  const ctx = new OfflineAudioContext(2, 1, rate);
  const ab = await ctx.decodeAudioData(buffer);
  const channels = Array.from({ length: ab.numberOfChannels }, (_, i) => ab.getChannelData(i).slice());
  return { sampleRate: ab.sampleRate, channels };
}

export class Analyzer {
  private worker: Worker;
  private nextId = 1;
  private waiters = new Map<number, (r: AnalyzeResponse) => void>();
  private chain: Promise<unknown> = Promise.resolve();
  private cancelled = new Set<File>();

  constructor() {
    this.worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (e: MessageEvent<AnalyzeResponse>) => this.waiters.get(e.data.id)?.(e.data);
  }

  dispose() {
    this.worker.terminate();
  }

  cancel(file: File) {
    this.cancelled.add(file);
  }

  /** 대기열에 넣는다. 한 번에 하나씩(메모리: 6분 스테레오가 약 130MB) */
  analyze(file: File, onStage: (s: Stage) => void, opts: { force?: boolean } = {}): Promise<AnalysisResult | undefined> {
    onStage('queued');
    const run = async () => {
      if (this.cancelled.has(file)) return undefined;
      onStage('hash');
      const key = await fileKey(file);
      if (!opts.force) {
        const cached = await loadAnalysis<AnalysisResult>(key);
        if (cached && cached.version === ANALYSIS_VERSION) {
          onStage('cached');
          return { ...cached, name: file.name };
        }
      }
      // 앞부분으로 형식을 본다: 무손실이면 워커가 직접 디코딩(비트 깊이 검사도 가능), 아니면 브라우저로
      const head = new Uint8Array(await file.slice(0, 12).arrayBuffer());
      const magic = String.fromCharCode(...head.subarray(0, 4));
      const tag8 = String.fromCharCode(...head.subarray(8, 12));
      const lossless = magic === 'RIFF' || magic === 'RF64' || magic === 'fLaC' || (magic === 'FORM' && (tag8 === 'AIFF' || tag8 === 'AIFC'));
      const viaBrowser = async (): Promise<AnalyzeRequest> => {
        onStage('decode');
        const pcm = await browserDecode(await file.arrayBuffer());
        return { type: 'pcm', id: 0, name: file.name, size: file.size, ...pcm };
      };
      const result = lossless
        ? await this.send({ type: 'file', id: 0, name: file.name, size: file.size, buffer: await file.arrayBuffer() }, onStage, viaBrowser)
        : await this.send(await viaBrowser(), onStage, viaBrowser);
      onStage('done');
      saveAnalysis(key, result);
      return result;
    };
    const p = this.chain.then(run, run);
    this.chain = p.catch(() => undefined);
    return p;
  }

  private send(
    req: AnalyzeRequest,
    onStage: (s: Stage) => void,
    fallback: () => Promise<AnalyzeRequest>,
  ): Promise<AnalysisResult> {
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      const post = (r: AnalyzeRequest) => {
        const msg = { ...r, id } as AnalyzeRequest;
        const transfer: Transferable[] = msg.type === 'file' ? [msg.buffer] : msg.channels.map((c) => c.buffer as ArrayBuffer);
        this.worker.postMessage(msg, transfer);
      };
      this.waiters.set(id, (m) => {
        if (m.type === 'stage') onStage(m.stage);
        else if (m.type === 'done') {
          this.waiters.delete(id);
          resolve(m.result);
        } else if (m.type === 'error') {
          this.waiters.delete(id);
          reject(new Error(m.message));
        } else if (m.type === 'need-browser-decode') {
          fallback()
            .then(post)
            .catch((e) => {
              this.waiters.delete(id);
              reject(new Error(`브라우저가 이 파일을 디코딩하지 못했어요(${e instanceof Error ? e.message : e}).`));
            });
        }
      });
      post(req);
    });
  }
}
