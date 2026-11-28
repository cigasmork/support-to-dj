import type { ConvertResult, InspectResult } from './convert';
import type { Level } from './encoder';
import type { AudioTags, Picture } from './types';
import type { AudioWorkerRequest, AudioWorkerResponse } from './worker';

type Pending = {
  resolve: (v: InspectResult | ConvertResult) => void;
  reject: (e: Error) => void;
  onProgress?: (fraction: number, stage: 'encode' | 'verify') => void;
};

/** 오디오 작업용 워커 묶음. 변환은 파일마다 무거워서 워커 수만큼만 동시에 돈다. */
export class AudioWorkerPool {
  private workers: Worker[] = [];
  private busy = new Set<Worker>();
  private queue: { req: AudioWorkerRequest; transfer: ArrayBuffer[]; pending: Pending }[] = [];
  private pending = new Map<number, Pending & { worker: Worker }>();
  private nextId = 1;

  constructor(size = Math.min(2, Math.max(1, (navigator.hardwareConcurrency || 2) - 1))) {
    for (let i = 0; i < size; i++) {
      const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
      w.onmessage = (e: MessageEvent<AudioWorkerResponse>) => this.onMessage(w, e.data);
      w.onerror = (e) => {
        for (const [id, p] of this.pending) {
          if (p.worker === w) {
            p.reject(new Error(e.message || '워커 오류'));
            this.pending.delete(id);
          }
        }
        this.busy.delete(w);
        this.pump();
      };
      this.workers.push(w);
    }
  }

  private onMessage(w: Worker, msg: AudioWorkerResponse) {
    const p = this.pending.get(msg.id);
    if (!p) return;
    if (msg.type === 'progress') {
      p.onProgress?.(msg.fraction, msg.stage);
      return;
    }
    this.pending.delete(msg.id);
    this.busy.delete(w);
    if (msg.type === 'error') p.reject(new Error(msg.message));
    else p.resolve(msg.result);
    this.pump();
  }

  private pump() {
    while (this.queue.length) {
      const free = this.workers.find((w) => !this.busy.has(w));
      if (!free) return;
      const job = this.queue.shift()!;
      this.busy.add(free);
      this.pending.set(job.req.id, { ...job.pending, worker: free });
      free.postMessage(job.req, job.transfer);
    }
  }

  private run<T extends InspectResult | ConvertResult>(
    make: (id: number) => AudioWorkerRequest,
    transfer: ArrayBuffer[],
    onProgress?: Pending['onProgress'],
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const req = make(this.nextId++);
      this.queue.push({ req, transfer, pending: { resolve: resolve as Pending['resolve'], reject, onProgress } });
      this.pump();
    });
  }

  inspect(buffer: ArrayBuffer): Promise<InspectResult> {
    return this.run((id) => ({ type: 'inspect', id, buffer }), [buffer]);
  }

  convert(
    buffer: ArrayBuffer,
    tags: AudioTags,
    picture: Picture | undefined,
    level: Level,
    onProgress?: Pending['onProgress'],
  ): Promise<ConvertResult> {
    return this.run((id) => ({ type: 'convert', id, buffer, tags, picture, level }), [buffer], onProgress);
  }

  dispose() {
    this.workers.forEach((w) => w.terminate());
    this.workers = [];
  }
}
