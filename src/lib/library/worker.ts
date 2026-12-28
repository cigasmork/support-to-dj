import { LibraryError, parseLibraryFiles, type ParsedLibrary } from './index';
import type { ParseOptions } from './types';

export interface WorkerRequest {
  files: { name: string; buffer: ArrayBuffer }[];
  options?: ParseOptions;
}

export type WorkerResponse =
  | { ok: true; library: ParsedLibrary; ms: number }
  | { ok: false; code: string; message: string };

// DOM과 WebWorker 타입 정의를 한 프로젝트에 같이 넣으면 충돌해서, 필요한 모양만 적는다.
const scope = self as unknown as {
  onmessage: ((e: MessageEvent<WorkerRequest>) => void) | null;
  postMessage(message: WorkerResponse): void;
};

scope.onmessage = (e) => {
  const t0 = performance.now();
  try {
    const library = parseLibraryFiles(e.data.files.map((f) => ({ name: f.name, bytes: new Uint8Array(f.buffer) })), e.data.options);
    scope.postMessage({ ok: true, library, ms: Math.round(performance.now() - t0) });
  } catch (err) {
    scope.postMessage(
      err instanceof LibraryError
        ? { ok: false, code: err.code, message: err.message }
        : { ok: false, code: 'internal', message: `읽는 중 오류가 났습니다: ${err instanceof Error ? err.message : String(err)}` },
    );
  }
};
