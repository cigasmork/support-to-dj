import { describe, expect, it } from 'vitest';
import type { Track } from '../../library/types';
import type { AnalysisResult } from '../analyze';
import { energyFrom, type EnergyFeatures } from '../structure';
import { buildReport, fitEnergyWeights, MIN_ENERGY_PAIRS, reportCsv } from '../validate';

const t = (p: Partial<Track> = {}): Track => ({ id: 'x', title: 'T', artist: 'A', cues: [], beatgrid: [], ...p });
const r = (bpm: number, cam: string, f?: EnergyFeatures): AnalysisResult =>
  ({
    name: 'f.wav',
    tempo: { bpm, confidence: 1, firstBeatSec: 0, downbeatSec: 0, alternatives: [] },
    key: { camelot: cam, name: '', confidence: 0.5, tuningCents: 0, chroma: [] },
    structure: f ? { sections: [], cues: [], barSec: 2, energy: energyFrom(f), features: f } : undefined,
  }) as unknown as AnalysisResult;

describe('검증 보고서', () => {
  it('BPM·키 비교 집계, 에너지 오차, CSV', () => {
    const f = { loud: 0.5, fast: 0.5, dense: 0.5, bright: 0.5 };
    const rep = buildReport([
      { result: r(128, '8A', f), track: t({ bpm: 128, camelot: '8A', energy: 6 }) },
      { result: r(128, '8A', f), track: t({ bpm: 64, camelot: '8B', energy: 4 }) },
      { result: r(128, '8A', f), track: t({ bpm: 124, camelot: '3B' }) },
      { result: r(128, '8A'), track: t() },
    ]);
    expect(rep.n).toBe(4);
    expect(rep.bpm).toMatchObject({ same: 1, half: 1, differs: 1, missing: 1 });
    expect(rep.key).toMatchObject({ same: 1, relative: 1, differs: 1, missing: 1 });
    expect(rep.energy?.n).toBe(2);
    expect(rep.energy?.mae).toBeCloseTo((Math.abs(6 - energyFrom(f)) + Math.abs(4 - energyFrom(f))) / 2, 1);
    const csv = reportCsv(rep);
    expect(csv.split('\r\n')[1]).toBe('"f.wav",128,128,same,8A,8A,same,0.5,6,' + energyFrom(f) + ',,');
  });
});

describe('에너지 가중치 다시 맞추기', () => {
  it('알려진 가중치로 만든 정답을 되찾는다', () => {
    const truth = { bias: 0.1, loud: 0.2, fast: 0.5, dense: 0.1, bright: 0.05 };
    let s = 3;
    const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    const data = Array.from({ length: 60 }, () => {
      const features = { loud: rnd(), fast: rnd(), dense: rnd(), bright: rnd() };
      return { features, target: 1 + 9 * (truth.bias + truth.loud * features.loud + truth.fast * features.fast + truth.dense * features.dense + truth.bright * features.bright) };
    });
    const fit = fitEnergyWeights(data, 0.001)!;
    expect(fit.weights.fast).toBeCloseTo(0.5, 1);
    expect(fit.weights.loud).toBeCloseTo(0.2, 1);
    expect(fit.maeAfter).toBeLessThan(0.1);
    expect(fit.maeAfter).toBeLessThan(fit.maeBefore);
  });
  it('곡이 너무 적으면 보정하지 않는다', () => {
    const one = { features: { loud: 0.5, fast: 0.5, dense: 0.5, bright: 0.5 }, target: 5 };
    expect(fitEnergyWeights(Array(MIN_ENERGY_PAIRS - 1).fill(one))).toBeUndefined();
  });
});
