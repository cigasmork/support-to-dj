/**
 * 곡 구조와 오토 큐(전자음악, 일정한 템포, 4/4 기준).
 *
 * 마디(4박)마다 음량(RMS), 저역·고역 세기, 킥 세기(박 위치의 저역 온셋)를 재고, 8마디(프레이즈) 블록으로 묶어
 * 규칙으로 이름을 붙인다.
 *   - 킥 있음: 블록의 킥 세기가 곡 중간값의 30% 이상
 *   - 꽉 참(full): 킥이 있고 음량이 곡의 상위 25% 수준에서 2.5dB 안
 *   - 인트로: 처음부터 첫 "꽉 참" 블록 전까지
 *   - 브레이크: 인트로 뒤, 킥이 빠지거나 음량이 6dB 넘게 떨어진 블록
 *   - 드롭: 브레이크 다음 킥이 돌아온 블록
 *   - 아웃트로: 마지막 "꽉 참" 블록 뒤
 * 큐: A 첫 다운비트, B 인트로 끝, C 첫 브레이크, D 첫 드롭, E 두 번째 드롭, F 아웃트로(믹스 아웃). 구간 시작마다 메모리 큐.
 *
 * 에너지(1~10, 추정): 메인 구간의 음량·BPM·온셋 밀도·고역 밝기를 섞은 값. 정답 데이터로 맞춘 값이 아니다.
 */
import type { Onsets, TempoResult } from './rhythm';
import { frameAt } from './rhythm';

export type SectionType = 'intro' | 'main' | 'break' | 'drop' | 'outro';

export const SECTION_LABEL: Record<SectionType, string> = {
  intro: '인트로',
  main: '메인',
  break: '브레이크',
  drop: '드롭',
  outro: '아웃트로',
};

export interface Section {
  type: SectionType;
  startBar: number;
  bars: number;
  startSec: number;
}

export interface AutoCue {
  /** 0 = A … 5 = F */
  slot: number;
  label: string;
  type: SectionType | 'start';
  sec: number;
  bar: number;
}

export interface EnergyFeatures {
  loud: number;
  fast: number;
  dense: number;
  bright: number;
}

/** 기본 가중치(정답 데이터 없이 정한 값). 사용자 라이브러리로 다시 맞출 수 있다(validate.ts) */
export const DEFAULT_ENERGY_WEIGHTS = { bias: 0, loud: 0.35, fast: 0.3, dense: 0.2, bright: 0.15 };
export type EnergyWeights = typeof DEFAULT_ENERGY_WEIGHTS;

export function energyFrom(f: EnergyFeatures, w: EnergyWeights = DEFAULT_ENERGY_WEIGHTS): number {
  const v = w.bias + w.loud * f.loud + w.fast * f.fast + w.dense * f.dense + w.bright * f.bright;
  return Math.round((1 + 9 * Math.max(0, Math.min(1, v))) * 10) / 10;
}

export interface StructureResult {
  sections: Section[];
  cues: AutoCue[];
  /** 1~10(소수 한 자리), 추정 */
  energy: number;
  /** 에너지 계산에 쓴 값(0~1). 사용자 라이브러리로 가중치를 다시 맞출 때 쓴다 */
  features: EnergyFeatures;
  barSec: number;
}

const PHRASE = 8;

const dB = (ms: number) => 10 * Math.log10(ms + 1e-12);
const pct = (a: number[], p: number) => {
  const s = [...a].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.max(0, Math.round((s.length - 1) * p)))] ?? 0;
};
const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / (a.length || 1);

interface BarFeat {
  rms: number;
  high: number;
  kick: number;
}

function barFeatures(x: Float32Array, fs: number, on: Onsets, tempo: TempoResult): { bars: BarFeat[]; barSec: number } {
  const beat = 60 / tempo.bpm;
  const barSec = beat * 4;
  const n = Math.floor((x.length / fs - tempo.downbeatSec) / barSec);
  const bars: BarFeat[] = [];
  const aH = 1 - Math.exp((-2 * Math.PI * 3000) / fs);
  let lp = 0;
  // 고역 통과 상태는 샘플 순서대로 진행해야 해서 한 번에 훑는다
  const hp = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) {
    lp += aH * (x[i] - lp);
    hp[i] = x[i] - lp;
  }
  for (let b = 0; b < n; b++) {
    const s0 = Math.round((tempo.downbeatSec + b * barSec) * fs);
    const s1 = Math.min(x.length, Math.round((tempo.downbeatSec + (b + 1) * barSec) * fs));
    let e = 0,
      h = 0;
    for (let i = s0; i < s1; i++) {
      e += x[i] * x[i];
      h += hp[i] * hp[i];
    }
    const len = Math.max(1, s1 - s0);
    let k = 0;
    for (let j = 0; j < 4; j++) {
      const fi = frameAt(tempo.downbeatSec + b * barSec + j * beat);
      let v = 0;
      for (let d = -1; d <= 1; d++) v = Math.max(v, on.low[fi + d] ?? 0);
      k += v / 4;
    }
    bars.push({ rms: dB(e / len), high: dB(h / len), kick: k });
  }
  return { bars, barSec };
}

export function detectStructure(x: Float32Array, fs: number, on: Onsets, tempo: TempoResult | undefined, integratedLufs: number): StructureResult | undefined {
  if (!tempo) return undefined;
  const { bars, barSec } = barFeatures(x, fs, on, tempo);
  const nb = Math.floor(bars.length / PHRASE);
  if (nb < 3) return undefined;
  const blocks = Array.from({ length: nb }, (_, i) => {
    const sl = bars.slice(i * PHRASE, (i + 1) * PHRASE);
    return { rms: mean(sl.map((b) => b.rms)), kick: mean(sl.map((b) => b.kick)), high: mean(sl.map((b) => b.high)) };
  });
  // 킥 세기는 저역 "증가량"이라, 베이스가 깔린 구간에서는 킥만 있는 인트로보다 훨씬 작게 잡힌다.
  // 그래서 가장 센 블록이 아니라 곡의 중간값을 기준으로 본다(킥이 빠진 브레이크는 그보다 열 배쯤 작다).
  const kickRef = pct(blocks.map((b) => b.kick), 0.5);
  const levelRef = pct(blocks.map((b) => b.rms), 0.75);
  const hasKick = blocks.map((b) => kickRef > 0.005 && b.kick >= kickRef * 0.3);
  const full = blocks.map((b, i) => hasKick[i] && b.rms >= levelRef - 2.5);
  const firstFull = full.indexOf(true);
  const lastFull = full.lastIndexOf(true);

  const type: SectionType[] = new Array(nb).fill('main');
  if (firstFull < 0) {
    // 킥이 꽉 찬 구간이 없는 곡(앰비언트 등): 구조를 나누지 않는다
    type.fill('main');
  } else {
    for (let i = 0; i < firstFull; i++) type[i] = 'intro';
    for (let i = lastFull + 1; i < nb; i++) type[i] = 'outro';
    let afterBreak = false;
    for (let i = firstFull; i <= lastFull; i++) {
      const isBreak = !hasKick[i] || blocks[i].rms < levelRef - 6;
      if (isBreak) {
        type[i] = 'break';
        afterBreak = true;
      } else {
        type[i] = afterBreak ? 'drop' : type[i - 1] === 'drop' ? 'drop' : 'main';
        if (afterBreak) afterBreak = false;
      }
    }
  }

  // 같은 이름의 블록을 이어 구간으로
  const sections: Section[] = [];
  for (let i = 0; i < nb; i++) {
    const last = sections[sections.length - 1];
    // 드롭 → 드롭은 브레이크를 사이에 두지 않으면 이어 붙인다
    if (last && last.type === type[i]) last.bars += PHRASE;
    else sections.push({ type: type[i], startBar: i * PHRASE, bars: PHRASE, startSec: round3(tempo.downbeatSec + i * PHRASE * barSec) });
  }
  // 남은 마디(8마디가 안 되는 끝부분)는 마지막 구간에 붙인다
  const rest = bars.length - nb * PHRASE;
  if (rest > 0) sections[sections.length - 1].bars += rest;

  const cues: AutoCue[] = [];
  const put = (slot: number, label: string, t: AutoCue['type'], bar: number) =>
    cues.push({ slot, label, type: t, bar, sec: round3(tempo.downbeatSec + bar * barSec) });
  put(0, '시작', 'start', 0);
  const intro = sections.find((s) => s.type === 'intro');
  if (intro) put(1, '인트로 끝', 'main', intro.startBar + intro.bars);
  const breaks = sections.filter((s) => s.type === 'break');
  const drops = sections.filter((s) => s.type === 'drop');
  if (breaks[0]) put(2, '브레이크', 'break', breaks[0].startBar);
  if (drops[0]) put(3, '드롭', 'drop', drops[0].startBar);
  if (drops[1]) put(4, '드롭 2', 'drop', drops[1].startBar);
  else if (breaks[1]) put(4, '브레이크 2', 'break', breaks[1].startBar);
  const outro = sections.find((s) => s.type === 'outro');
  if (outro) put(5, '아웃트로', 'outro', outro.startBar);

  // 에너지: 메인·드롭 블록 기준
  const mainIdx = type.map((t, i) => (t === 'main' || t === 'drop' ? i : -1)).filter((i) => i >= 0);
  const use = mainIdx.length ? mainIdx : blocks.map((_, i) => i);
  const density = mean(use.flatMap((i) => bars.slice(i * PHRASE, (i + 1) * PHRASE).map((b) => b.kick)));
  const bright = mean(use.map((i) => blocks[i].high - blocks[i].rms)); // 고역이 전체에서 차지하는 정도(dB)
  const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
  const loud = clamp01(((Number.isFinite(integratedLufs) ? integratedLufs : -20) + 18) / 11); // −18 → 0, −7 → 1
  const fast = clamp01((tempo.bpm - 90) / 55); // 90 → 0, 145 → 1
  const dense = clamp01(density / 0.6);
  const brightS = clamp01((bright + 25) / 20); // 고역이 −25dB → 0, −5dB → 1
  const features: EnergyFeatures = { loud, fast, dense, bright: brightS };
  const energy = energyFrom(features);

  return { sections, cues, energy, features, barSec };
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;
