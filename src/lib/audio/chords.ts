/**
 * 코드 인식(장·단 3화음 24개 + 코드 없음). DJ가 매시업·하모닉 믹스에서 "이 곡이 어떤 진행을 도는지" 보는 용도.
 *
 * 1. 크로마: 11,025Hz 모노에 4096점 STFT(홉 1024 ≈ 93ms). 70Hz~2kHz의 봉우리만 반음으로 접는다(키 분석의 튜닝 보정,
 *    250Hz 아래 베이스는 두 배). 봉우리만 세서 드럼의 넓은 잡음이 화음을 흐리지 않게 한다.
 * 2. 박마다 평균(비트그리드가 있으면 박, 없으면 0.5초). 정규화.
 * 3. 화음 템플릿(근음·3도·5도)과의 코사인 유사도 → 박마다 점수. 소리가 작거나 고르게 퍼진 박은 "코드 없음(N)".
 * 4. HMM(비터비): 같은 코드에 머무를 확률을 높게 둬서 박 단위로 흔들리지 않게 한다.
 * 5. 반복 진행: 마디마다 대표 코드를 뽑고, 4·8마디 단위로 가장 자주 반복되는 진행을 찾는다.
 * 한계: 7th·sus 등은 가장 가까운 3화음으로, 드럼만 있는 구간은 N으로 나온다.
 */
import { FFT, hann } from './fft';
import { ANALYSIS_RATE } from './rhythm';

const NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
export const NO_CHORD = 'N';

export interface ChordSegment {
  chord: string;
  startSec: number;
  endSec: number;
}

export interface ChordResult {
  segments: ChordSegment[];
  /** 가장 자주 반복되는 진행(마디마다 하나), 없으면 빈 배열 */
  progression: string[];
  /** 그 진행이 몇 번 나오는지 */
  repeats: number;
}

export const chordName = (i: number) => (i >= 24 ? NO_CHORD : `${NAMES[i % 12]}${i >= 12 ? 'm' : ''}`);

const TEMPLATES: number[][] = (() => {
  const t: number[][] = [];
  for (let m = 0; m < 2; m++)
    for (let r = 0; r < 12; r++) {
      const v = new Array(12).fill(0);
      v[r] = 1;
      v[(r + (m ? 3 : 4)) % 12] = 1;
      v[(r + 7) % 12] = 1;
      const n = Math.sqrt(3);
      t.push(v.map((x) => x / n));
    }
  return t;
})();

const N = 4096;
const HOP = 1024;

/** 프레임별 크로마(12) + 크기 */
function chromaFrames(x: Float32Array, tuneSemis: number): { chroma: Float32Array[]; energy: Float32Array; hopSec: number } {
  const fs = ANALYSIS_RATE;
  const frames = Math.max(0, Math.floor((x.length - N) / HOP) + 1);
  const fft = new FFT(N);
  const win = hann(N);
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  const binHz = fs / N;
  const k0 = Math.ceil(70 / binHz);
  const k1 = Math.floor(2000 / binHz);
  const pcOf = new Int8Array(k1 + 2);
  const wOf = new Float32Array(k1 + 2);
  for (let k = k0; k <= k1; k++) {
    const midi = 69 + 12 * Math.log2((k * binHz) / 440) - tuneSemis;
    const near = Math.round(midi);
    pcOf[k] = ((near % 12) + 12) % 12;
    // 반음 가운데에서 먼 칸은 덜 센다
    wOf[k] = Math.max(0, 1 - 2 * Math.abs(midi - near));
  }
  const chroma: Float32Array[] = [];
  const energy = new Float32Array(frames);
  const mag = new Float64Array(k1 + 2);
  for (let f = 0; f < frames; f++) {
    const s = f * HOP;
    for (let i = 0; i < N; i++) {
      re[i] = x[s + i] * win[i];
      im[i] = 0;
    }
    fft.transform(re, im);
    const c = new Float32Array(12);
    let e = 0;
    let max = 0;
    for (let k = k0 - 1; k <= k1 + 1; k++) {
      mag[k] = Math.sqrt(re[k] * re[k] + im[k] * im[k]);
      if (k >= k0 && k <= k1) {
        e += mag[k];
        if (mag[k] > max) max = mag[k];
      }
    }
    // 봉우리만 센다: 킥·하이햇처럼 넓게 퍼지는 소리가 모든 음에 고르게 끼는 것을 막는다.
    // 베이스(250Hz 아래)는 근음을 드러내서 두 배로(E ↔ C#m처럼 두 음을 공유하는 코드를 가른다)
    // 무음 프레임: 크로마 0(나누기 0으로 NaN이 생기면 비터비 전체가 망가진다)
    for (let k = max > 0 ? k0 : k1 + 1; k <= k1; k++) {
      const m = mag[k];
      if (m < max * 0.05 || m < mag[k - 1] || m < mag[k + 1]) continue;
      c[pcOf[k]] += (m / max) * wOf[k] * (k * binHz < 250 ? 2 : 1);
    }
    chroma.push(c);
    energy[f] = e;
  }
  return { chroma, energy, hopSec: HOP / fs };
}

/** 비터비: 박마다 25개 상태의 점수 → 가장 그럴듯한 코드 열 */
function viterbi(scores: number[][], stay = 0.9): number[] {
  const S = 25;
  const T = scores.length;
  if (!T) return [];
  const lStay = Math.log(stay);
  const lMove = Math.log((1 - stay) / (S - 1));
  let prev = scores[0].slice();
  const back: Uint8Array[] = [];
  for (let t = 1; t < T; t++) {
    let best = -Infinity;
    let bi = 0;
    for (let j = 0; j < S; j++)
      if (prev[j] > best) {
        best = prev[j];
        bi = j;
      }
    const cur = new Array(S);
    const bk = new Uint8Array(S);
    for (let j = 0; j < S; j++) {
      const a = prev[j] + lStay;
      const b = best + lMove;
      if (a >= b) {
        cur[j] = a + scores[t][j];
        bk[j] = j;
      } else {
        cur[j] = b + scores[t][j];
        bk[j] = bi;
      }
    }
    back.push(bk);
    prev = cur;
  }
  let s = prev.indexOf(Math.max(...prev));
  const path = [s];
  for (let t = T - 2; t >= 0; t--) {
    s = back[t][s];
    path.push(s);
  }
  return path.reverse();
}

export interface ChordOptions {
  /** 박 길이(초)와 첫 박. 없으면 0.5초 칸 */
  beatSec?: number;
  firstBeatSec?: number;
  /** 마디 첫 박(반복 진행을 마디 단위로 찾을 때) */
  downbeatSec?: number;
  /** 키 분석의 튜닝 편차(센트) */
  tuningCents?: number;
}

export function detectChords(x: Float32Array, opts: ChordOptions = {}): ChordResult | undefined {
  const { chroma, energy, hopSec } = chromaFrames(x, (opts.tuningCents ?? 0) / 100);
  if (chroma.length < 8) return undefined;
  const dur = x.length / ANALYSIS_RATE;
  const step = opts.beatSec ?? 0.5;
  const t0 = ((opts.firstBeatSec ?? 0) % step + step) % step;
  // 칸 경계: [t0 - step, t0, t0 + step, …] 중 곡 안의 것
  const edges: number[] = [0];
  for (let t = t0; t < dur; t += step) if (t > 0) edges.push(t);
  edges.push(dur);
  const maxE = Math.max(...energy);
  const scores: number[][] = [];
  for (let i = 0; i + 1 < edges.length; i++) {
    // 프레임 가운데 = f*hop + N/2
    const a = Math.max(0, Math.ceil((edges[i] - N / 2 / ANALYSIS_RATE) / hopSec));
    const b = Math.min(chroma.length - 1, Math.floor((edges[i + 1] - N / 2 / ANALYSIS_RATE) / hopSec));
    const c = new Array(12).fill(0);
    let e = 0;
    let n = 0;
    for (let f = a; f <= b; f++) {
      for (let k = 0; k < 12; k++) c[k] += chroma[f][k];
      e += energy[f];
      n++;
    }
    const norm = Math.sqrt(c.reduce((s, v) => s + v * v, 0)) || 1;
    const v = c.map((x) => x / norm);
    const sims = TEMPLATES.map((tp) => tp.reduce((s, w, k) => s + w * v[k], 0));
    const quiet = !n || e / n < maxE * 0.02;
    // 코드 없음: 조용하거나 어떤 3화음과도 덜 닮았을 때
    const nSim = quiet ? 1 : 0.62;
    scores.push([...sims, nSim].map((s) => 12 * s));
  }
  const path = viterbi(scores);
  const segments: ChordSegment[] = [];
  for (let i = 0; i < path.length; i++) {
    const chord = chordName(path[i]);
    const last = segments[segments.length - 1];
    if (last && last.chord === chord) last.endSec = edges[i + 1];
    else segments.push({ chord, startSec: round2(edges[i]), endSec: edges[i + 1] });
  }
  for (const s of segments) s.endSec = round2(s.endSec);
  const { progression, repeats } = loopOf(segments, opts);
  return { segments, progression, repeats };
}

/** 마디마다 대표 코드(가장 오래 울린 것) → 4·8마디 반복 중 가장 많이 나오는 것 */
function loopOf(segments: ChordSegment[], opts: ChordOptions): { progression: string[]; repeats: number } {
  if (!opts.beatSec) return { progression: [], repeats: 0 };
  const bar = opts.beatSec * 4;
  const start = opts.downbeatSec ?? opts.firstBeatSec ?? 0;
  const end = segments.at(-1)?.endSec ?? 0;
  const bars: string[] = [];
  for (let t = start; t + bar <= end + 0.01; t += bar) {
    const dur = new Map<string, number>();
    for (const s of segments) {
      const o = Math.min(t + bar, s.endSec) - Math.max(t, s.startSec);
      if (o > 0) dur.set(s.chord, (dur.get(s.chord) ?? 0) + o);
    }
    bars.push([...dur.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? NO_CHORD);
  }
  let best: { progression: string[]; repeats: number } = { progression: [], repeats: 0 };
  for (const len of [4, 8, 2]) {
    const count = new Map<string, number>();
    for (let i = 0; i + len <= bars.length; i += len) {
      const seq = bars.slice(i, i + len);
      if (seq.every((c) => c === NO_CHORD) || new Set(seq).size < 2) continue;
      const k = seq.join(' ');
      count.set(k, (count.get(k) ?? 0) + 1);
    }
    for (const [k, n] of count) {
      // 같은 횟수면 짧은 진행이 먼저 들어오므로, 더 많이 반복될 때만 바꾼다
      if (n >= 2 && n > best.repeats) best = { progression: k.split(' '), repeats: n };
    }
    if (best.repeats >= 2) break;
  }
  // "Am F C G Am F C G"처럼 8마디가 4마디의 두 번이면 4마디로
  const p = best.progression;
  if (p.length === 8 && p.slice(0, 4).join() === p.slice(4).join()) best = { progression: p.slice(0, 4), repeats: best.repeats * 2 };
  return best;
}

const round2 = (n: number) => Math.round(n * 100) / 100;
