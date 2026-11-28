/**
 * BPM·비트그리드 감지(일정한 템포의 4/4 댄스 음악 기준).
 *
 * 1. 11,025Hz 모노로 줄인다.
 * 2. 온셋 세기: 512점 STFT(홉 128 ≈ 11.6ms)의 로그 크기 증가량 합(spectral flux). 저역(≤ 170Hz)은 따로도 모은다.
 * 3. 대략적인 템포: 온셋 세기의 자기상관(70~180 BPM). ⅔·3/2배 오인은 위상 히스토그램으로 거르고, 반/두 배는 자기상관 × 템포 선호(95~145 평평)로 고른다.
 * 4. 정밀 템포와 위상: 후보 BPM을 ±1.2 BPM 범위에서 0.01씩 바꿔 가며, 곡 전체 온셋을 한 박 안의 위상(64칸)으로
 *    접은 히스토그램이 가장 뾰족한 BPM을 고른다(템포가 조금만 틀려도 곡 끝으로 갈수록 위상이 퍼진다).
 * 5. 마디 첫 박: 박 위치의 저역 온셋을 4박 주기로 더해 가장 센 자리.
 */
import { FFT, hann } from './fft';

export const ANALYSIS_RATE = 11025;

export interface TempoResult {
  bpm: number;
  /** 0~1: 위상 히스토그램이 얼마나 뾰족한가 */
  confidence: number;
  /** 0 이후 첫 박(초) */
  firstBeatSec: number;
  /** 첫 마디 첫 박(초) */
  downbeatSec: number;
  /** 반/두 배 후보와 점수(화면 안내용) */
  alternatives: { bpm: number; score: number }[];
}

/** 4차 버터워스 저역 통과(바이쿼드 2단) 후 선형 보간으로 줄인다 */
export function resampleTo(x: Float32Array, fs: number, target = ANALYSIS_RATE): Float32Array {
  if (fs === target) return x;
  const fc = target * 0.45;
  const qs = [0.5411961, 1.3065630];
  let y = Float32Array.from(x);
  for (const q of qs) {
    const w0 = (2 * Math.PI * fc) / fs;
    const alpha = Math.sin(w0) / (2 * q);
    const cw = Math.cos(w0);
    const a0 = 1 + alpha;
    const b0 = (1 - cw) / 2 / a0;
    const b1 = (1 - cw) / a0;
    const b2 = b0;
    const a1 = (-2 * cw) / a0;
    const a2 = (1 - alpha) / a0;
    let x1 = 0,
      x2 = 0,
      y1 = 0,
      y2 = 0;
    for (let i = 0; i < y.length; i++) {
      const xi = y[i];
      const v = b0 * xi + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
      x2 = x1;
      x1 = xi;
      y2 = y1;
      y1 = v;
      y[i] = v;
    }
  }
  const ratio = fs / target;
  const n = Math.floor(y.length / ratio);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const p = i * ratio;
    const j = Math.floor(p);
    const f = p - j;
    out[i] = y[j] * (1 - f) + (y[j + 1] ?? y[j]) * f;
  }
  y = out;
  return y;
}

const N = 512;
const HOP = 128;
export const HOP_SEC = HOP / ANALYSIS_RATE;
/**
 * flux[i]가 가리키는 시각 보정. 로그 크기 증가량은 소리의 시작이 창 가운데(N/2)를 지난 뒤 한 홉 늦게 가장 커져서
 * 창 가운데 + 한 홉이다(합성 킥으로 여러 BPM·샘플레이트에서 재서 맞춤, 오차 ±3ms).
 */
const FRAME_OFFSET = (N / 2 + HOP) / ANALYSIS_RATE;

/** 시각(초)에 해당하는 온셋 프레임 번호 */
export const frameAt = (sec: number) => Math.round((sec - FRAME_OFFSET) / HOP_SEC);

export interface Onsets {
  full: Float32Array;
  low: Float32Array;
  /** 박 찾기용: 저역(킥) 위주로 섞은 것. 전 대역만 쓰면 엇박 하이햇이 박으로 잡힌다 */
  beat: Float32Array;
  /** 프레임별 저역 크기(증가량이 아니라 크기). 킥과 엇박 베이스를 가르는 데 쓴다 */
  lowLevel: Float32Array;
}

export function onsetEnvelope(x: Float32Array): Onsets {
  const frames = Math.max(0, Math.floor((x.length - N) / HOP) + 1);
  const fft = new FFT(N);
  const win = hann(N);
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  const half = N / 2;
  let prev = new Float64Array(half);
  let cur = new Float64Array(half);
  const full = new Float32Array(frames);
  const low = new Float32Array(frames);
  const lowLevel = new Float32Array(frames);
  const lowBins = Math.ceil((170 / ANALYSIS_RATE) * N);
  for (let f = 0; f < frames; f++) {
    const s = f * HOP;
    for (let i = 0; i < N; i++) {
      re[i] = x[s + i] * win[i];
      im[i] = 0;
    }
    fft.transform(re, im);
    let sum = 0;
    let lsum = 0;
    for (let k = 1; k < half; k++) {
      const mag = Math.sqrt(re[k] * re[k] + im[k] * im[k]);
      if (k <= lowBins) lowLevel[f] += mag;
      const m = Math.log1p(100 * mag);
      cur[k] = m;
      const d = m - prev[k];
      if (d > 0) {
        sum += d;
        if (k <= lowBins) lsum += d;
      }
    }
    full[f] = f ? sum : 0;
    low[f] = f ? lsum : 0;
    const t = prev;
    prev = cur;
    cur = t;
  }
  const F = normalizeEnv(full);
  const L = normalizeEnv(low);
  const beat = new Float32Array(frames);
  for (let i = 0; i < frames; i++) beat[i] = L[i] + 0.5 * F[i];
  return { full: F, low: L, beat, lowLevel };
}

/** 1초 이동 평균을 빼고(느린 음량 변화 제거) 양수만 남긴 뒤 최댓값 1로 */
function normalizeEnv(e: Float32Array): Float32Array {
  const w = Math.round(1 / HOP_SEC);
  const out = new Float32Array(e.length);
  let acc = 0;
  for (let i = 0; i < e.length; i++) {
    acc += e[i];
    if (i >= w) acc -= e[i - w];
    const v = e[i] - acc / Math.min(i + 1, w);
    out[i] = v > 0 ? v : 0;
  }
  let max = 0;
  for (const v of out) if (v > max) max = v;
  if (max > 0) for (let i = 0; i < out.length; i++) out[i] /= max;
  return out;
}

function autocorr(e: Float32Array, lag: number): number {
  let s = 0;
  for (let i = lag; i < e.length; i++) s += e[i] * e[i - lag];
  return s / (e.length - lag);
}

const lagOf = (bpm: number) => 60 / bpm / HOP_SEC;
const bpmOf = (lag: number) => 60 / (lag * HOP_SEC);

/** 위상 히스토그램 점수: 곡 전체 온셋을 한 박 위상(64칸)으로 접었을 때 가장 큰 칸 ÷ 평균 */
function phaseHist(e: Float32Array, bpm: number, bins = 64): { peak: number; ratio: number; phase: number } {
  const period = lagOf(bpm);
  const h = new Float64Array(bins);
  let total = 0;
  for (let i = 0; i < e.length; i++) {
    const v = e[i];
    if (!v) continue;
    const ph = (i / period) % 1;
    h[Math.floor(ph * bins) % bins] += v;
    total += v;
  }
  // 이웃 칸과 함께 본다(위상이 칸 경계에 걸릴 수 있어서)
  let best = 0;
  let bi = 0;
  for (let b = 0; b < bins; b++) {
    const v = h[b] + 0.5 * (h[(b + 1) % bins] + h[(b + bins - 1) % bins]);
    if (v > best) {
      best = v;
      bi = b;
    }
  }
  // 정확한 위상: 가장 큰 칸 주변의 원형 가중 평균
  let sx = 0,
    sy = 0;
  for (let d = -2; d <= 2; d++) {
    const b = (bi + d + bins) % bins;
    const a = ((b + 0.5) / bins) * 2 * Math.PI;
    sx += h[b] * Math.cos(a);
    sy += h[b] * Math.sin(a);
  }
  const phase = ((Math.atan2(sy, sx) / (2 * Math.PI)) % 1 + 1) % 1;
  const mean = total / bins || 1;
  return { peak: best, ratio: best / (2 * mean), phase };
}

export interface TempoOptions {
  minBpm?: number;
  maxBpm?: number;
}

export function detectTempo(on: Onsets, opts: TempoOptions = {}): TempoResult | undefined {
  const e = on.beat;
  if (e.length * HOP_SEC < 5) return undefined; // 5초도 안 되는 짧은 소리
  const minB = opts.minBpm ?? 70;
  const maxB = opts.maxBpm ?? 180;
  // 1) 자기상관(정수 지연)
  const lo = Math.floor(lagOf(maxB * 1.02));
  const hi = Math.ceil(lagOf(minB * 0.98));
  const ac = new Float64Array(hi * 2 + 2);
  for (let L = Math.max(2, Math.floor(lo / 2)); L <= Math.min(hi * 2 + 1, e.length - 1); L++) ac[L] = autocorr(e, L);
  const score = (L: number) => {
    const a = (x: number) => {
      const i = Math.floor(x);
      const f = x - i;
      return (ac[i] ?? 0) * (1 - f) + (ac[i + 1] ?? 0) * f;
    };
    // 박 간격과 그 두 배(마디 반)의 상관을 함께 본다
    return a(L) + 0.5 * a(2 * L);
  };
  let bestL = lo;
  let best = -Infinity;
  for (let L = lo; L <= hi; L++) {
    const s = score(L);
    if (s > best) {
      best = s;
      bestL = L;
    }
  }
  // 포물선 보간
  const s0 = score(bestL - 1);
  const s2 = score(bestL + 1);
  const denom = s0 - 2 * best + s2;
  const Lf = denom < 0 ? bestL + (0.5 * (s0 - s2)) / denom : bestL;
  const coarse = bpmOf(Lf);

  // 2) 후보 묶음 A = 대략값의 ½·1·2배, B = ⅔·3/2배(엇박 때문에 자기상관이 1.5박에서 커지는 오인).
  //    곡 전체를 한 박으로 접은 위상 히스토그램이 B에서 확실히(10% 넘게) 더 뾰족할 때만 B로 간다
  //    (틀린 템포로 접으면 박이 여러 위상으로 흩어진다). 묶음 안의 반/두 배는 자기상관 × 템포 선호(95~145 평평).
  // 템포 선호: 95~145 BPM은 평평하게, 그 밖은 옥타브 거리에 따라 서서히(σ = 0.5옥타브) 낮춘다
  const prior = (b: number) => {
    const d = b < 95 ? Math.log2(95 / b) : b > 145 ? Math.log2(b / 145) : 0;
    return Math.exp(-0.5 * Math.pow(d / 0.5, 2));
  };
  const sharpness = (b: number) => {
    let r = 0;
    for (let d = -0.6; d <= 0.6 + 1e-9; d += 0.1) r = Math.max(r, phaseHist(e, b + d).ratio);
    return r;
  };
  const inRange = (b: number) => b >= minB && b <= maxB;
  const famA = [0.5, 1, 2].map((r) => coarse * r).filter(inRange);
  const famB = [2 / 3, 1.5].map((r) => coarse * r).filter(inRange);
  const bestA = Math.max(0, ...famA.map(sharpness));
  const bestB = Math.max(0, ...famB.map(sharpness));
  const fam = bestB > bestA * 1.1 ? [...famB, ...famB.flatMap((b) => [b / 2, b * 2]).filter(inRange)] : famA;
  const scored = fam.map((b) => ({ bpm: b, score: Math.max(0, score(lagOf(b))) * prior(b) }));
  scored.sort((a, b) => b.score - a.score);
  const pick = scored[0]?.bpm ?? coarse;

  // 3) 정밀 템포: 위상 히스토그램이 가장 뾰족한 BPM
  let fine = { bpm: pick, ratio: 0, phase: 0 };
  const scan = (from: number, to: number, step: number) => {
    for (let b = from; b <= to + 1e-9; b += step) {
      const h = phaseHist(e, b);
      if (h.ratio > fine.ratio) fine = { bpm: b, ratio: h.ratio, phase: h.phase };
    }
  };
  scan(pick - 1.2, pick + 1.2, 0.02);
  const c = fine.bpm;
  scan(c - 0.03, c + 0.03, 0.002);
  let bpm = fine.bpm;
  // 대부분의 댄스 음악은 정수 BPM: 0.03 안이면 정수로(위상은 다시 계산)
  const r = Math.round(bpm);
  if (Math.abs(bpm - r) <= 0.03) {
    const h = phaseHist(e, r);
    if (h.ratio >= fine.ratio * 0.97) {
      bpm = r;
      fine = { bpm: r, ratio: h.ratio, phase: h.phase };
    }
  }
  bpm = Math.round(bpm * 100) / 100;

  // 4) 첫 박과 마디 첫 박
  const period = 60 / bpm;
  const t0 = fine.phase * lagOf(bpm) * HOP_SEC + FRAME_OFFSET;
  let first = ((t0 % period) + period) % period;
  // 엇박 베이스(하우스)도 저역 온셋이 커서 반 박 어긋날 수 있다. 박 직후 저역 크기가 반 박 뒤보다 확실히 작으면 옮긴다
  const lowAt = (start: number) => {
    let sum = 0;
    let cnt = 0;
    for (let t = start; t < e.length * HOP_SEC; t += period) {
      const fi = Math.round((t - FRAME_OFFSET) / HOP_SEC);
      let v = 0;
      for (let d = 0; d <= 4; d++) v = Math.max(v, on.lowLevel[fi + d] ?? 0);
      sum += v;
      cnt++;
    }
    return cnt ? sum / cnt : 0;
  };
  const here = lowAt(first);
  const half = lowAt(first + period / 2);
  if (half > here * 1.15) first = (first + period / 2) % period;
  const nBeats = Math.floor((e.length * HOP_SEC - first) / period);
  const bar = [0, 0, 0, 0];
  for (let j = 0; j < nBeats; j++) {
    const fi = Math.round((first + j * period - FRAME_OFFSET) / HOP_SEC);
    let v = 0;
    for (let d = -1; d <= 1; d++) v = Math.max(v, on.low[fi + d] ?? 0);
    bar[j % 4] += v;
  }
  const k = bar.indexOf(Math.max(...bar));
  const confidence = Math.max(0, Math.min(1, (fine.ratio - 1) / 6));
  return {
    bpm,
    confidence: Math.round(confidence * 100) / 100,
    firstBeatSec: Math.round(first * 1000) / 1000,
    downbeatSec: Math.round((first + k * period) * 1000) / 1000,
    alternatives: scored.map((s) => ({ bpm: Math.round(s.bpm * 100) / 100, score: Math.round(s.score * 1000) / 1000 })),
  };
}
