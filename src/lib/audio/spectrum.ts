/**
 * 곡 전체의 평균 스펙트럼과 스펙트로그램, 고역 차단 주파수.
 *
 * 손실 압축(MP3·AAC) 인코더는 비트레이트에 따라 정해진 주파수 위를 잘라 버린다(128kbps ≈ 16~17kHz,
 * 192 ≈ 18.5~19kHz, 320 ≈ 20kHz). 그래서 평균 스펙트럼에 "절벽"이 생긴다. 실제 악기 소리는 고역으로 갈수록
 * 서서히 줄어든다. 절벽 위치와 높이로 원래 음질을 추정한다.
 */
import { FFT, hann } from './fft';

const N = 4096;
const MAX_FRAMES = 700;
const BAND_HZ = 100;
export const SPEC_ROWS = 160;
export const SPEC_COLS = 360;

export interface SpectrumResult {
  /** 100Hz 대역별 평균 파워(dB, 최댓값 0 기준) */
  bandsDb: number[];
  bandHz: number;
  /** 차단 주파수(Hz). 절벽이 없으면 신호가 남아 있는 가장 높은 주파수 */
  cutoffHz: number;
  /** 절벽처럼 잘렸나 */
  sharp: boolean;
  /** 절벽 높이(dB) */
  dropDb: number;
  /** 스펙트로그램: SPEC_COLS × SPEC_ROWS, 열 우선, 0~255(위가 높은 주파수 = 행 번호 큰 쪽) */
  spectrogram: Uint8Array;
  nyquist: number;
}

export function analyzeSpectrum(mono: Float32Array, fs: number): SpectrumResult {
  const fft = new FFT(N);
  const win = hann(N);
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  const half = N / 2;
  const avg = new Float64Array(half);
  const nyquist = fs / 2;

  const count = Math.max(1, Math.min(MAX_FRAMES, Math.floor(mono.length / N)));
  const step = count > 1 ? (mono.length - N) / (count - 1) : 0;
  const spec = new Float64Array(SPEC_COLS * SPEC_ROWS);
  const specN = new Uint16Array(SPEC_COLS);
  const rowOf = new Uint16Array(half);
  for (let k = 0; k < half; k++) rowOf[k] = Math.min(SPEC_ROWS - 1, Math.floor((k / half) * SPEC_ROWS));

  for (let f = 0; f < count; f++) {
    const start = Math.floor(f * step);
    for (let i = 0; i < N; i++) {
      re[i] = (mono[start + i] ?? 0) * win[i];
      im[i] = 0;
    }
    fft.transform(re, im);
    const col = Math.min(SPEC_COLS - 1, Math.floor((f / count) * SPEC_COLS));
    specN[col]++;
    const base = col * SPEC_ROWS;
    for (let k = 0; k < half; k++) {
      const p = re[k] * re[k] + im[k] * im[k];
      avg[k] += p;
      spec[base + rowOf[k]] += p;
    }
  }

  // 100Hz 대역 평균(dB)
  const binHz = fs / N;
  const nb = Math.floor(nyquist / BAND_HZ);
  const sum = new Float64Array(nb);
  const cnt = new Uint32Array(nb);
  for (let k = 1; k < half; k++) {
    const b = Math.min(nb - 1, Math.floor((k * binHz) / BAND_HZ));
    sum[b] += avg[k] / count;
    cnt[b]++;
  }
  const raw = Array.from(sum, (s, i) => 10 * Math.log10((cnt[i] ? s / cnt[i] : 0) + 1e-20));
  const top = Math.max(...raw);
  const bandsDb = raw.map((v) => Math.max(-140, v - top));

  const cut = findCutoff(bandsDb, nyquist);

  // 스펙트로그램(열마다 정규화한 dB를 0~255로)
  const img = new Uint8Array(SPEC_COLS * SPEC_ROWS);
  let maxP = 0;
  for (let c = 0; c < SPEC_COLS; c++) {
    const n = specN[c] || 1;
    for (let r = 0; r < SPEC_ROWS; r++) maxP = Math.max(maxP, spec[c * SPEC_ROWS + r] / n);
  }
  const floorDb = -100;
  for (let c = 0; c < SPEC_COLS; c++) {
    const n = specN[c] || 1;
    for (let r = 0; r < SPEC_ROWS; r++) {
      const db = 10 * Math.log10(spec[c * SPEC_ROWS + r] / n / (maxP || 1) + 1e-20);
      img[c * SPEC_ROWS + r] = Math.round(255 * Math.max(0, Math.min(1, (db - floorDb) / -floorDb)));
    }
  }
  return { bandsDb, bandHz: BAND_HZ, ...cut, spectrogram: img, nyquist };
}

const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / (a.length || 1);

/**
 * 절벽 찾기: 경계 b마다 "아래 1kHz 평균"과 "위(200Hz 건너) 1kHz 평균"의 차이를 보고,
 * 경계 위 전체가 아래보다 충분히 낮은 곳 가운데 차이가 가장 큰 곳을 고른다.
 */
export function findCutoff(bandsDb: number[], nyquist: number): { cutoffHz: number; sharp: boolean; dropDb: number } {
  const nb = bandsDb.length;
  const from = Math.floor(10000 / BAND_HZ);
  const to = nb - Math.ceil(600 / BAND_HZ);
  // 위쪽 최댓값(뒤에서부터 누적)
  const maxAbove = new Array<number>(nb + 1).fill(-Infinity);
  for (let i = nb - 1; i >= 0; i--) maxAbove[i] = Math.max(maxAbove[i + 1], bandsDb[i]);
  let best = { b: -1, drop: 0 };
  for (let b = from; b < to; b++) {
    const below = mean(bandsDb.slice(b - 10, b));
    const above = mean(bandsDb.slice(b + 2, Math.min(nb, b + 12)));
    const drop = below - above;
    if (drop >= 25 && maxAbove[b + 2] <= below - 15 && drop > best.drop) best = { b, drop };
  }
  if (best.b >= 0) {
    // 정확한 위치: 절벽 근처에서 (아래 + 위)/2 보다 큰 가장 높은 대역
    const below = mean(bandsDb.slice(best.b - 10, best.b));
    const mid = below - best.drop / 2;
    let e = best.b;
    for (let i = Math.max(0, best.b - 10); i < Math.min(nb, best.b + 4); i++) if (bandsDb[i] > mid) e = i + 1;
    return { cutoffHz: Math.min(nyquist, e * BAND_HZ), sharp: true, dropDb: Math.round(best.drop) };
  }
  // 절벽 없음: 신호가 남아 있는 가장 높은 주파수. 손실 압축이 잘라 낸 곳은 −120dB 아래로 텅 비지만,
  // 저음 위주의 곡은 고역이 −70~−80dB로 작게 이어지기도 해서 −90dB를 기준으로 한다
  let e = 0;
  for (let i = 0; i < nb; i++) if (bandsDb[i] > -90) e = i + 1;
  return { cutoffHz: Math.min(nyquist, e * BAND_HZ), sharp: false, dropDb: 0 };
}
