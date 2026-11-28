import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { separate } from '../chunk';
import { SPLEETER_CHUNK, SPLEETER_STEMS, separateChunk, spleeterModel, type StemRunner } from '../spleeter';

const noise = (n: number, seed: number, amp = 0.3) => {
  const x = new Float32Array(n);
  let s = seed;
  for (let i = 0; i < n; i++) {
    s = (s * 16807) % 2147483647;
    x[i] = ((s / 2147483647) * 2 - 1) * amp;
  }
  return x;
};

/** 가짜 모델: 스템마다 주파수대를 다르게 키운 "추정" → 마스크가 제각각이어도 합은 원곡이어야 한다 */
const fake: StemRunner = async (stem, input) => {
  const idx = SPLEETER_STEMS.indexOf(stem);
  const out = new Float32Array(input.length);
  for (let i = 0; i < input.length; i++) {
    const k = i % 1024;
    const w = [k < 100 ? 3 : 0.2, k > 600 ? 2 : 0.5, k < 40 ? 4 : 0.1, 1][idx];
    out[i] = input[i] * w;
  }
  return out;
};

const errDb = (a: Float32Array, b: Float32Array) => {
  let e = 0,
    p = 0;
  for (let i = 0; i < a.length; i++) {
    e += (a[i] - b[i]) ** 2;
    p += b[i] ** 2;
  }
  return 10 * Math.log10(e / p);
};

describe('Spleeter 연결부(가짜 모델)', () => {
  it('조각 하나: 네 스템의 합 = 원곡', async () => {
    const L = noise(44100 * 3, 3);
    const R = noise(44100 * 3, 7);
    const stems = await separateChunk([L, R], fake);
    for (let c = 0; c < 2; c++) {
      const sum = new Float32Array(L.length);
      for (const s of stems) for (let i = 0; i < sum.length; i++) sum[i] += s[c][i];
      expect(errDb(sum, c ? R : L)).toBeLessThan(-100);
    }
    // 스템마다 다르게 나뉘었는지(보컬 = 저역 키움)
    expect(errDb(stems[0][0], L)).toBeGreaterThan(-20);
  });

  it('조각 여러 개를 겹쳐 이어도 합 = 원곡', async () => {
    const n = SPLEETER_CHUNK * 2 + 12345;
    const L = noise(n, 11);
    const R = noise(n, 13);
    const stems = await separate([L, R], spleeterModel(fake, 1));
    const sum = new Float32Array(n);
    for (const s of stems) for (let i = 0; i < n; i++) sum[i] += s[0][i];
    expect(errDb(sum, L)).toBeLessThan(-100);
  }, 120000);
});

// 실제 모델(test-models/spleeter, git 제외). 없으면 건너뛴다.
const dir = join(process.cwd(), 'test-models', 'spleeter');
const hasModels = SPLEETER_STEMS.every((s) => existsSync(join(dir, `${s}.fp16.onnx`)));
describe.skipIf(!hasModels)('실제 Spleeter ONNX(onnxruntime-web, Node)', () => {
  it('합성 곡: 합 = 원곡, 드럼은 드럼 스템으로', async () => {
    const ort = await import('onnxruntime-web');
    ort.env.wasm.numThreads = 1;
    const sessions = new Map<string, import('onnxruntime-web').InferenceSession>();
    for (const s of SPLEETER_STEMS) sessions.set(s, await ort.InferenceSession.create(readFileSync(join(dir, `${s}.fp16.onnx`)), { executionProviders: ['wasm'] }));
    const run: StemRunner = async (stem, input) => {
      const sess = sessions.get(stem)!;
      const r = await sess.run({ x: new ort.Tensor('float32', input, [2, 1, 512, 1024]) });
      return r.y.data as Float32Array;
    };
    // 6초: 킥(60Hz 감쇠) + 패드(화음)
    const fs = 44100;
    const n = fs * 6;
    const kick = new Float32Array(n);
    const pad = new Float32Array(n);
    for (let b = 0; b < 12; b++) {
      const s0 = Math.round(b * 0.5 * fs);
      for (let i = 0; i < fs * 0.2 && s0 + i < n; i++) kick[s0 + i] = 0.7 * Math.sin(2 * Math.PI * (55 + 100 * Math.exp(-i / fs * 40)) * (i / fs)) * Math.exp(-(i / fs) * 12);
    }
    for (let i = 0; i < n; i++) pad[i] = 0.08 * (Math.sin((2 * Math.PI * 440 * i) / fs) + Math.sin((2 * Math.PI * 554.4 * i) / fs) + Math.sin((2 * Math.PI * 659.3 * i) / fs));
    const mix = kick.map((v, i) => v + pad[i]);
    const t0 = performance.now();
    const stems = await separateChunk([mix, mix.slice()], run);
    const ms = performance.now() - t0;
    const sum = new Float32Array(n);
    for (const s of stems) for (let i = 0; i < n; i++) sum[i] += s[0][i];
    expect(errDb(sum, mix)).toBeLessThan(-80);
    // 드럼 스템이 킥을 대부분 가져갔는지: 드럼 스템과 킥의 차이가 믹스와 킥의 차이보다 작다
    const drums = stems[1][0];
    expect(errDb(drums, kick)).toBeLessThan(errDb(mix, kick));
    console.info(`실제 모델 6초 분리 ${ms.toFixed(0)}ms, 드럼↔킥 ${errDb(drums, kick).toFixed(1)}dB, 믹스↔킥 ${errDb(mix, kick).toFixed(1)}dB`);
  }, 300000);
});
