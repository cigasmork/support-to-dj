/// <reference lib="webworker" />
/**
 * 스템 분리 워커: onnxruntime-web으로 Spleeter 4스템을 돌린다.
 * WebGPU가 되면 GPU로, 아니면 WASM(교차 출처 격리면 멀티스레드)으로.
 */
import * as ort from 'onnxruntime-web/webgpu';
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.jsep.wasm?url';
import mjsUrl from 'onnxruntime-web/ort-wasm-simd-threaded.jsep.mjs?url';
import { separate } from './chunk';
import { spleeterModel, SPLEETER_STEMS, type StemRunner } from './spleeter';

export type StemRequest =
  | { type: 'init'; models: Record<string, ArrayBuffer>; preferGpu: boolean; threads?: number }
  | { type: 'separate'; left: Float32Array; right: Float32Array };

export type StemResponse =
  | { type: 'ready'; backend: 'webgpu' | 'wasm'; threads: number }
  | { type: 'progress'; done: number; total: number }
  | { type: 'done'; stems: Float32Array[][]; ms: number }
  | { type: 'error'; message: string }
  /** 진행 단계 기록(문제를 찾을 때 콘솔에 남긴다) */
  | { type: 'log'; message: string };

const scope = self as unknown as {
  onmessage: ((e: MessageEvent<StemRequest>) => void) | null;
  postMessage(m: StemResponse, transfer?: Transferable[]): void;
  crossOriginIsolated: boolean;
};

// 멀티스레드 보조 워커가 런타임 스크립트(.mjs)를 찾을 수 있게 두 경로를 모두 준다
ort.env.wasm.wasmPaths = { wasm: wasmUrl, mjs: mjsUrl };
let threads = scope.crossOriginIsolated ? Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1)) : 1;

const sessions = new Map<string, ort.InferenceSession>();
let backend: 'webgpu' | 'wasm' = 'wasm';

const log = (message: string) => scope.postMessage({ type: 'log', message });

async function init(models: Record<string, ArrayBuffer>, preferGpu: boolean, wantThreads?: number) {
  if (wantThreads) threads = Math.min(threads, wantThreads);
  ort.env.wasm.numThreads = threads;
  log(`init: preferGpu=${preferGpu}, isolated=${scope.crossOriginIsolated}, threads=${threads}`);
  const gpuOk = preferGpu && 'gpu' in navigator && !!(await Promise.race([
    (navigator as unknown as { gpu: { requestAdapter(): Promise<unknown> } }).gpu.requestAdapter().catch(() => null),
    new Promise((r) => setTimeout(() => r(null), 3000)),
  ]));
  log(`gpu adapter: ${gpuOk}`);
  const tryCreate = async (ep: 'webgpu' | 'wasm') => {
    for (const s of SPLEETER_STEMS) {
      log(`create ${ep} ${s}`);
      sessions.set(s, await ort.InferenceSession.create(new Uint8Array(models[s]), { executionProviders: [ep] }));
    }
    backend = ep;
    log(`ready ${ep}`);
  };
  if (gpuOk) {
    try {
      await tryCreate('webgpu');
      return;
    } catch (e) {
      log(`webgpu failed: ${e instanceof Error ? e.message : e}`);
      sessions.clear();
    }
  }
  await tryCreate('wasm');
}

const run: StemRunner = async (stem, input) => {
  const sess = sessions.get(stem)!;
  const r = await sess.run({ x: new ort.Tensor('float32', input, [2, 1, 512, 1024]) });
  return r.y.data as Float32Array;
};

scope.onmessage = async (e) => {
  const m = e.data;
  try {
    if (m.type === 'init') {
      await init(m.models, m.preferGpu, m.threads);
      scope.postMessage({ type: 'ready', backend, threads: backend === 'wasm' ? threads : 0 });
    } else {
      const t0 = performance.now();
      const stems = await separate([m.left, m.right], spleeterModel(run), (p) => scope.postMessage({ type: 'progress', done: p.done, total: p.total }));
      scope.postMessage({ type: 'done', stems, ms: performance.now() - t0 }, stems.flat().map((c) => c.buffer as ArrayBuffer));
    }
  } catch (err) {
    scope.postMessage({ type: 'error', message: err instanceof Error ? err.message : String(err) });
  }
};
