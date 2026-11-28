/**
 * 키 감지: 크로마(12음 분포) → 24개 장·단조 프로필과 상관계수.
 *
 * - 11,025Hz 모노에 8192점 STFT(주파수 해상도 1.35Hz, 홉 4096 ≈ 0.37초)
 * - 55Hz~2kHz 피크만 쓴다(드럼의 넓은 잡음과 높은 배음을 줄이려고). 각 프레임을 최댓값으로 나눠서 크게 울린 구간이
 *   곡 전체를 덮어쓰지 않게 한다. 250Hz 아래(베이스) 피크는 두 배로 센다.
 * - 나란한조(C장조 ↔ A단조)는 같은 음을 써서 점수 차가 작다. 0.08보다 작으면 으뜸음이 더 세게 울린 쪽을 고른다.
 * - 한계: 같은 코드를 같은 길이로 도는 진행(Am–F–C–G ↔ C–G–Am–F)은 음 분포가 같아서 장·단조를 가릴 수 없다.
 *   실제 곡은 으뜸화음이 길거나 베이스가 으뜸음을 오래 누르는 일이 많아서 거기에 기댄다.
 * - 튜닝: 피크들의 반음 편차(센트)의 가중 원형 평균만큼 보정한다(A=440에서 어긋난 곡).
 * - 프로필: Temperley(2001)와 Krumhansl-Kessler(1990)를 표준화해서 평균. 둘을 섞으면 장·단조 혼동이 줄었다(합성 화음 시험).
 */
import { camelotFromPitchClass } from '../library/keys';
import { FFT, hann } from './fft';
import { ANALYSIS_RATE } from './rhythm';

export interface KeyResult {
  camelot: string;
  /** "A minor" 같은 이름 */
  name: string;
  /** 0~1: 1등과 2등(나란한조 제외)의 차이 */
  confidence: number;
  /** 튜닝 편차(센트) */
  tuningCents: number;
  /** 2등 후보 */
  second?: string;
  chroma: number[];
}

const NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

const TEMPERLEY_MAJ = [5.0, 2.0, 3.5, 2.0, 4.5, 4.0, 2.0, 4.5, 2.0, 3.5, 1.5, 4.0];
const TEMPERLEY_MIN = [5.0, 2.0, 3.5, 4.5, 2.0, 4.0, 2.0, 4.5, 3.5, 2.0, 1.5, 4.0];
const KK_MAJ = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const KK_MIN = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

const zscore = (v: number[]) => {
  const m = v.reduce((a, b) => a + b, 0) / v.length;
  const sd = Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / v.length) || 1;
  return v.map((x) => (x - m) / sd);
};
const MAJ = zscore(TEMPERLEY_MAJ).map((x, i) => x + zscore(KK_MAJ)[i]);
const MIN = zscore(TEMPERLEY_MIN).map((x, i) => x + zscore(KK_MIN)[i]);

function corr(a: number[], b: number[]): number {
  const za = zscore(a);
  const zb = zscore(b);
  return za.reduce((s, x, i) => s + x * zb[i], 0) / a.length;
}

const N = 8192;
const HOP = 4096;
/** 나란한조 점수 차가 이보다 작으면 으뜸음 세기로 고른다 */
const REL_MARGIN = 0.08;

export function detectKey(x: Float32Array, fs = ANALYSIS_RATE): KeyResult | undefined {
  const frames = Math.floor((x.length - N) / HOP) + 1;
  if (frames < 4) return undefined;
  const fft = new FFT(N);
  const win = hann(N);
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  const binHz = fs / N;
  const k0 = Math.ceil(55 / binHz);
  const k1 = Math.floor(2000 / binHz);
  const mag = new Float64Array(k1 + 2);
  // 1단계: 피크 모으기(프레임마다 정규화), 2단계: 튜닝 보정 후 12음으로 접기
  const peaks: { midi: number; w: number }[] = [];
  for (let f = 0; f < frames; f++) {
    const s = f * HOP;
    let energy = 0;
    for (let i = 0; i < N; i++) {
      const v = x[s + i] * win[i];
      re[i] = v;
      im[i] = 0;
      energy += v * v;
    }
    if (energy < 1e-6) continue;
    fft.transform(re, im);
    let max = 0;
    for (let k = k0 - 1; k <= k1 + 1; k++) {
      mag[k] = Math.sqrt(re[k] * re[k] + im[k] * im[k]);
      if (mag[k] > max) max = mag[k];
    }
    if (!max) continue;
    for (let k = k0; k <= k1; k++) {
      const m = mag[k];
      if (m < max * 0.05 || m < mag[k - 1] || m < mag[k + 1]) continue;
      // 포물선 보간으로 정확한 주파수
      const a = mag[k - 1],
        c = mag[k + 1];
      const d = (0.5 * (a - c)) / (a - 2 * m + c || 1);
      const hz = (k + d) * binHz;
      // 베이스(250Hz 아래)는 으뜸음을 드러내는 일이 많아서 두 배로 센다
      peaks.push({ midi: 69 + 12 * Math.log2(hz / 440), w: (m / max) * (hz < 250 ? 2 : 1) });
    }
  }
  if (peaks.length < 20) return undefined;
  // 튜닝: 반음 편차의 원형 평균(−50~+50센트)
  let sx = 0,
    sy = 0;
  for (const p of peaks) {
    const a = 2 * Math.PI * (p.midi - Math.round(p.midi));
    sx += p.w * Math.cos(a);
    sy += p.w * Math.sin(a);
  }
  const tune = Math.atan2(sy, sx) / (2 * Math.PI); // 반음 단위
  const chroma = new Array(12).fill(0);
  for (const p of peaks) {
    const m = p.midi - tune;
    const pc = ((Math.round(m) % 12) + 12) % 12;
    // 반음 가운데에서 먼 피크(불협 성분)는 덜 센다
    const off = Math.abs(m - Math.round(m));
    chroma[pc] += p.w * (1 - off);
  }
  const scores: { pc: number; minor: boolean; r: number }[] = [];
  for (let pc = 0; pc < 12; pc++) {
    const rot = (prof: number[]) => prof.map((_, i) => prof[(i - pc + 12) % 12]);
    scores.push({ pc, minor: false, r: corr(chroma, rot(MAJ)) });
    scores.push({ pc, minor: true, r: corr(chroma, rot(MIN)) });
  }
  scores.sort((a, b) => b.r - a.r);
  let best = scores[0];
  // 나란한조(C장조 ↔ A단조)는 같은 음을 써서 점수가 비슷하게 나온다. 차이가 작으면 으뜸음이 더 세게 울리는 쪽
  const relPc = best.minor ? (best.pc + 3) % 12 : (best.pc + 9) % 12;
  const rel = scores.find((s) => s.pc === relPc && s.minor !== best.minor)!;
  if (best.r - rel.r < REL_MARGIN && chroma[rel.pc] > chroma[best.pc]) best = rel;
  const cam = camelotFromPitchClass(best.pc, best.minor);
  // 나란한조(같은 카멜롯 번호)는 섞어 쓰기 쉬워서 2등 비교에서 뺀다
  const second = scores.find((s) => camelotFromPitchClass(s.pc, s.minor).slice(0, -1) !== cam.slice(0, -1)) ?? scores[1];
  const confidence = Math.max(0, Math.min(1, (best.r - second.r) / 0.25));
  return {
    camelot: cam,
    name: `${NAMES[best.pc]} ${best.minor ? 'minor' : 'major'}`,
    confidence: Math.round(confidence * 100) / 100,
    tuningCents: Math.round(tune * 100),
    second: camelotFromPitchClass(second.pc, second.minor),
    chroma: chroma.map((v) => Math.round(v * 100) / 100),
  };
}
