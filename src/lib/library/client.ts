import type { ParseOptions, ParsedLibrary } from './types';
import type { WorkerRequest, WorkerResponse } from './worker';

export class ParseFailure extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

/** 파싱을 Web Worker에서 돌린다. 큰 라이브러리에서도 화면이 멈추지 않는다. */
export function parseInWorker(files: { name: string; buffer: ArrayBuffer }[], options?: ParseOptions): Promise<{ library: ParsedLibrary; ms: number }> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<WorkerResponse>) => {
      worker.terminate();
      if (e.data.ok) resolve({ library: e.data.library, ms: e.data.ms });
      else reject(new ParseFailure(e.data.code, e.data.message));
    };
    worker.onerror = (e) => {
      worker.terminate();
      reject(new ParseFailure('internal', e.message || '워커 오류'));
    };
    const req: WorkerRequest = { files, options };
    worker.postMessage(req, files.map((f) => f.buffer));
  });
}
