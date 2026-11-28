/**
 * Spleeter 4스템(보컬·드럼·베이스·그 밖) 분리기. 모델(ONNX)은 크기 스펙트로그램만 다루고,
 * STFT·마스크·역STFT는 여기서 한다. 규칙은 변환본 모델 카드(Best-Practice/spleeter-4stems-onnx)를 그대로 따른다.
 *   - 44.1kHz 스테레오, 주기형 Hann(4096), 홉 1024, 앞쪽에 4096−1024 샘플 0 패딩
 *   - 입력 x: float32 [2, splits, 512, 1024] = 크기 스펙트로그램의 아래 1024칸(≈ 11kHz)
 *   - 마스크: (e² + 1e-10/4) / (Σe² + 1e-10). 1024칸 위는 프레임 평균으로 채운다("average")
 *   - 원래 복소 스펙트럼에 곱한다(위상 그대로) → 네 스템의 합 = 원곡(수학적으로)
 * 곡 전체를 한 번에 하면 메모리가 수백 MB라, 512프레임에 맞는 길이(약 11.8초)로 조각내 겹쳐 잇는다(chunk.ts).
 */
import { FFT } from '../audio/fft';
import type { SeparateModel } from './chunk';

export const SPLEETER_STEMS = ['vocals', 'drums', 'bass', 'other'] as const;
export const SPLEETER_RATE = 44100;
const N = 4096;
const HOP = 1024;
const PAD = N - HOP;
const T = 512;
const F = 1024;
const BINS = N / 2 + 1;
/** 512프레임에 딱 맞는 조각 길이(샘플) */
export const SPLEETER_CHUNK = T * HOP - PAD;

const WIN = (() => {
  const w = new Float64Array(N);
  // 주기형 Hann(np.hanning(N+1)[:-1]): 대칭형과 한 샘플 다르다
  for (let i = 0; i < N; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);
  return w;
})();

interface Spec {
  frames: number;
  re: Float32Array;
  im: Float32Array;
}

function stft(x: Float32Array, fft: FFT): Spec {
  const frames = Math.ceil((PAD + x.length) / HOP);
  const re = new Float32Array(frames * BINS);
  const im = new Float32Array(frames * BINS);
  const fr = new Float64Array(N);
  const fi = new Float64Array(N);
  for (let f = 0; f < frames; f++) {
    for (let i = 0; i < N; i++) {
      const j = f * HOP + i - PAD;
      fr[i] = j >= 0 && j < x.length ? x[j] * WIN[i] : 0;
      fi[i] = 0;
    }
    fft.transform(fr, fi);
    re.set(Float32Array.from(fr.subarray(0, BINS)), f * BINS);
    im.set(Float32Array.from(fi.subarray(0, BINS)), f * BINS);
  }
  return { frames, re, im };
}

function istft(re: Float32Array, im: Float32Array, frames: number, length: number, fft: FFT): Float32Array {
  const total = (frames - 1) * HOP + N;
  const out = new Float64Array(total);
  const wsum = new Float64Array(total);
  const fr = new Float64Array(N);
  const fi = new Float64Array(N);
  for (let f = 0; f < frames; f++) {
    for (let k = 0; k < BINS; k++) {
      fr[k] = re[f * BINS + k];
      fi[k] = im[f * BINS + k];
    }
    for (let k = 1; k < N / 2; k++) {
      fr[N - k] = fr[k];
      fi[N - k] = -fi[k];
    }
    fft.transform(fr, fi, true);
    const at = f * HOP;
    for (let i = 0; i < N; i++) {
      out[at + i] += fr[i] * WIN[i];
      wsum[at + i] += WIN[i] * WIN[i];
    }
  }
  const y = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const w = wsum[PAD + i];
    y[i] = w > 1e-8 ? out[PAD + i] / w : 0;
  }
  return y;
}

/** 스템 하나 추정: 입력 [2, 1, 512, 1024] → 같은 모양의 크기 추정 */
export type StemRunner = (stem: (typeof SPLEETER_STEMS)[number], input: Float32Array) => Promise<Float32Array>;

/** 스테레오 조각 하나를 네 스템으로(조각 길이 ≤ SPLEETER_CHUNK) */
export async function separateChunk(ch: Float32Array[], run: StemRunner): Promise<Float32Array[][]> {
  const fft = new FFT(N);
  const specs = ch.map((x) => stft(x, fft));
  const frames = specs[0].frames;
  if (frames > T) throw new Error('조각이 너무 깁니다.');
  // 모델 입력: 크기, 아래 1024칸, 512프레임까지 0으로 채움
  const input = new Float32Array(2 * T * F);
  for (let c = 0; c < 2; c++)
    for (let f = 0; f < frames; f++)
      for (let k = 0; k < F; k++) {
        const i = f * BINS + k;
        input[(c * T + f) * F + k] = Math.hypot(specs[c].re[i], specs[c].im[i]);
      }
  const est: Float32Array[] = [];
  for (const s of SPLEETER_STEMS) est.push(await run(s, input));
  const out: Float32Array[][] = SPLEETER_STEMS.map(() => []);
  const sq = (v: number) => v * v;
  for (let c = 0; c < 2; c++) {
    const masks = SPLEETER_STEMS.map(() => new Float32Array(frames * BINS));
    for (let f = 0; f < frames; f++) {
      const base = (c * T + f) * F;
      const sums = new Array(SPLEETER_STEMS.length).fill(0);
      for (let k = 0; k < F; k++) {
        let denom = 1e-10;
        for (let s = 0; s < est.length; s++) denom += sq(est[s][base + k]);
        for (let s = 0; s < est.length; s++) {
          const m = (sq(est[s][base + k]) + 1e-10 / est.length) / denom;
          masks[s][f * BINS + k] = m;
          sums[s] += m;
        }
      }
      // 1024칸 위: 프레임 평균("average")
      for (let s = 0; s < est.length; s++) {
        const avg = sums[s] / F;
        for (let k = F; k < BINS; k++) masks[s][f * BINS + k] = avg;
      }
    }
    for (let s = 0; s < est.length; s++) {
      const re = new Float32Array(frames * BINS);
      const im = new Float32Array(frames * BINS);
      for (let i = 0; i < re.length; i++) {
        re[i] = specs[c].re[i] * masks[s][i];
        im[i] = specs[c].im[i] * masks[s][i];
      }
      out[s][c] = istft(re, im, frames, ch[c].length, fft);
    }
  }
  return out;
}

/** chunk.ts의 separate()에 넣을 모델 */
export function spleeterModel(run: StemRunner, overlapSec = 2): SeparateModel {
  return {
    name: 'Spleeter 4stems',
    stems: [...SPLEETER_STEMS],
    sampleRate: SPLEETER_RATE,
    chunk: SPLEETER_CHUNK,
    overlap: Math.round(overlapSec * SPLEETER_RATE),
    run: (input) => separateChunk(input, run),
  };
}
