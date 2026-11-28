/// <reference lib="webworker" />
/** 오디오 → MIDI 워커: 앱에 포함한 basic-pitch 모델(nmp.onnx)을 onnxruntime-web(WASM)으로 돌린다 */
import * as ort from 'onnxruntime-web/webgpu';
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.jsep.wasm?url';
import mjsUrl from 'onnxruntime-web/ort-wasm-simd-threaded.jsep.mjs?url';
import modelUrl from './model/nmp.onnx?url';
import { N_SAMPLES, transcribe, type NoteEvent } from './basicpitch';

export type MidiRequest = { mono: Float32Array };
export type MidiResponse = { type: 'progress'; done: number; total: number } | { type: 'done'; notes: NoteEvent[]; ms: number } | { type: 'error'; message: string };

const scope = self as unknown as {
  onmessage: ((e: MessageEvent<MidiRequest>) => void) | null;
  postMessage(m: MidiResponse): void;
  crossOriginIsolated: boolean;
};

ort.env.wasm.wasmPaths = { wasm: wasmUrl, mjs: mjsUrl };
ort.env.wasm.numThreads = scope.crossOriginIsolated ? Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1)) : 1;

let session: Promise<ort.InferenceSession> | undefined;
const getSession = () =>
  (session ??= fetch(modelUrl)
    .then((r) => r.arrayBuffer())
    .then((b) => ort.InferenceSession.create(new Uint8Array(b), { executionProviders: ['wasm'] })));

scope.onmessage = async (e) => {
  try {
    const sess = await getSession();
    const t0 = performance.now();
    const notes = await transcribe(
      e.data.mono,
      async (w) => {
        const r = await sess.run({ 'serving_default_input_2:0': new ort.Tensor('float32', w, [1, N_SAMPLES, 1]) });
        return { note: r['StatefulPartitionedCall:1'].data as Float32Array, onset: r['StatefulPartitionedCall:2'].data as Float32Array };
      },
      (done, total) => scope.postMessage({ type: 'progress', done, total }),
    );
    scope.postMessage({ type: 'done', notes, ms: performance.now() - t0 });
  } catch (err) {
    scope.postMessage({ type: 'error', message: err instanceof Error ? err.message : String(err) });
  }
};
