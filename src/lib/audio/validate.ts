/**
 * 실제 라이브러리로 분석 정확도 검증: 라이브러리(Rekordbox·Mixed In Key 등)가 이미 가진 BPM·키·에너지·핫큐를
 * 정답으로 보고 분석 결과와 비교한다. 에너지는 사용자 라이브러리에 맞춰 가중치를 다시 맞출 수 있다.
 */
import type { Track } from '../library/types';
import type { AnalysisResult } from './analyze';
import { compareCues, compareWithTrack, type BpmMatch, type KeyMatch } from './library';
import { DEFAULT_ENERGY_WEIGHTS, energyFrom, type EnergyFeatures, type EnergyWeights } from './structure';

export interface ValidationRow {
  name: string;
  track: Track;
  result: AnalysisResult;
  bpm: BpmMatch;
  key: KeyMatch;
  energyLib?: number;
  energyOurs?: number;
  cues?: { total: number; matched: number };
}

export interface ValidationReport {
  n: number;
  bpm: Record<BpmMatch, number>;
  key: Record<KeyMatch, number>;
  energy?: { n: number; mae: number; corr: number };
  cues?: { tracks: number; total: number; matched: number };
  rows: ValidationRow[];
}

const zero = <K extends string>(keys: K[]) => Object.fromEntries(keys.map((k) => [k, 0])) as Record<K, number>;

export function buildReport(pairs: { result: AnalysisResult; track: Track }[], weights: EnergyWeights = DEFAULT_ENERGY_WEIGHTS): ValidationReport {
  const bpm = zero<BpmMatch>(['same', 'half', 'double', 'differs', 'missing']);
  const key = zero<KeyMatch>(['same', 'relative', 'adjacent', 'differs', 'missing']);
  const rows: ValidationRow[] = [];
  const ePairs: [number, number][] = [];
  let cueTracks = 0,
    cueTotal = 0,
    cueMatched = 0;
  for (const { result, track } of pairs) {
    const c = compareWithTrack(result, track);
    bpm[c.bpm]++;
    key[c.key]++;
    const ours = result.structure ? energyFrom(result.structure.features, weights) : undefined;
    const lib = track.energy;
    if (ours !== undefined && lib !== undefined) ePairs.push([lib, ours]);
    const cc = compareCues(result, track);
    if (cc) {
      cueTracks++;
      cueTotal += cc.total;
      cueMatched += cc.matched;
    }
    rows.push({ name: result.name, track, result, bpm: c.bpm, key: c.key, energyLib: lib, energyOurs: ours, cues: cc ? { total: cc.total, matched: cc.matched } : undefined });
  }
  return {
    n: pairs.length,
    bpm,
    key,
    energy: ePairs.length ? { n: ePairs.length, mae: mae(ePairs), corr: corr(ePairs) } : undefined,
    cues: cueTracks ? { tracks: cueTracks, total: cueTotal, matched: cueMatched } : undefined,
    rows,
  };
}

const mae = (p: [number, number][]) => Math.round((p.reduce((a, [x, y]) => a + Math.abs(x - y), 0) / p.length) * 100) / 100;

function corr(p: [number, number][]): number {
  const n = p.length;
  if (n < 3) return NaN;
  const mx = p.reduce((a, [x]) => a + x, 0) / n;
  const my = p.reduce((a, [, y]) => a + y, 0) / n;
  let sxy = 0,
    sxx = 0,
    syy = 0;
  for (const [x, y] of p) {
    sxy += (x - mx) * (y - my);
    sxx += (x - mx) ** 2;
    syy += (y - my) ** 2;
  }
  return sxx && syy ? Math.round((sxy / Math.sqrt(sxx * syy)) * 100) / 100 : NaN;
}

/** 보정에 필요한 최소 곡 수 */
export const MIN_ENERGY_PAIRS = 10;

/**
 * 에너지 가중치 다시 맞추기: 목표 (E−1)/9 ≈ bias + Σ w·feature 를 최소제곱으로.
 * 곡이 적을 때 튀지 않도록 기본 가중치 쪽으로 당기는 릿지(λ)를 둔다.
 */
export function fitEnergyWeights(
  data: { features: EnergyFeatures; target: number }[],
  lambda = 0.05,
): { weights: EnergyWeights; maeBefore: number; maeAfter: number } | undefined {
  if (data.length < MIN_ENERGY_PAIRS) return undefined;
  const keys = ['loud', 'fast', 'dense', 'bright'] as const;
  const prior = [DEFAULT_ENERGY_WEIGHTS.bias, ...keys.map((k) => DEFAULT_ENERGY_WEIGHTS[k])];
  const P = 5;
  const A = Array.from({ length: P }, () => new Array(P).fill(0));
  const b = new Array(P).fill(0);
  for (const d of data) {
    const x = [1, ...keys.map((k) => d.features[k])];
    const y = (d.target - 1) / 9;
    for (let i = 0; i < P; i++) {
      b[i] += x[i] * y;
      for (let j = 0; j < P; j++) A[i][j] += x[i] * x[j];
    }
  }
  // 릿지: (XᵀX + λnI)w = Xᵀy + λn·prior
  const ln = lambda * data.length;
  for (let i = 0; i < P; i++) {
    A[i][i] += ln;
    b[i] += ln * prior[i];
  }
  const w = solve(A, b);
  if (!w) return undefined;
  const weights: EnergyWeights = { bias: w[0], loud: w[1], fast: w[2], dense: w[3], bright: w[4] };
  const err = (ws: EnergyWeights) => mae(data.map((d) => [d.target, energyFrom(d.features, ws)] as [number, number]));
  return { weights, maeBefore: err(DEFAULT_ENERGY_WEIGHTS), maeAfter: err(weights) };
}

/** 가우스 소거(부분 피벗) */
function solve(A: number[][], b: number[]): number[] | undefined {
  const n = b.length;
  const M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-12) return undefined;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((r, i) => r[n] / r[i]);
}

/** 검증 결과 CSV(엑셀용 BOM) */
export function reportCsv(r: ValidationReport): string {
  const q = (s: unknown) => `"${String(s ?? '').replace(/"/g, '""')}"`;
  const lines = ['파일,라이브러리 BPM,분석 BPM,BPM 비교,라이브러리 키,분석 키,키 비교,키 신뢰도,라이브러리 에너지,분석 에너지,핫큐 수,오토 큐 근처 핫큐'];
  for (const x of r.rows) {
    lines.push(
      [
        q(x.name),
        x.track.bpm ?? '',
        x.result.tempo?.bpm ?? '',
        x.bpm,
        x.track.camelot ?? '',
        x.result.key?.camelot ?? '',
        x.key,
        x.result.key?.confidence ?? '',
        x.energyLib ?? '',
        x.energyOurs ?? '',
        x.cues?.total ?? '',
        x.cues?.matched ?? '',
      ].join(','),
    );
  }
  return '﻿' + lines.join('\r\n') + '\r\n';
}
