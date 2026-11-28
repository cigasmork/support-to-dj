import { describe, expect, it } from 'vitest';
import { detectTempo, onsetEnvelope, resampleTo } from '../rhythm';

/**
 * 합성 댄스 비트: 4분음표 킥(60Hz 감쇠 사인 + 클릭), 8분 하이햇(잡음), 마디 첫 박은 킥을 더 세게.
 * offset초에 첫 박이 오고, 그 첫 박이 마디 첫 박이 되도록 downbeatAt번째 박을 강조한다.
 */
function beat(fs: number, bpm: number, sec: number, offset: number, downbeatAt = 0): Float32Array {
  const n = Math.round(fs * sec);
  const x = new Float32Array(n);
  const period = 60 / bpm;
  let seed = 9;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  for (let j = 0; offset + j * period < sec; j++) {
    const t0 = offset + j * period;
    const accent = (j - downbeatAt) % 4 === 0 ? 1 : 0.55;
    const s0 = Math.round(t0 * fs);
    for (let i = 0; i < fs * 0.25 && s0 + i < n; i++) {
      const t = i / fs;
      x[s0 + i] += accent * 0.8 * Math.sin(2 * Math.PI * (60 + 90 * Math.exp(-t * 40)) * t) * Math.exp(-t * 12);
    }
    // 오프비트 하이햇
    const h0 = Math.round((t0 + period / 2) * fs);
    for (let i = 0; i < fs * 0.03 && h0 + i < n; i++) x[h0 + i] += 0.15 * rnd() * Math.exp((-i / fs) * 120);
  }
  // 깔린 패드(템포와 무관한 화음)
  for (let i = 0; i < n; i++) x[i] += 0.05 * Math.sin((2 * Math.PI * 220 * i) / fs) + 0.04 * Math.sin((2 * Math.PI * 277.2 * i) / fs);
  return x;
}

const run = (x: Float32Array, fs: number) => detectTempo(onsetEnvelope(resampleTo(x, fs)))!;

describe('BPM·비트그리드', () => {
  const cases: [number, number, number][] = [
    [128, 44100, 0.37],
    [124.5, 48000, 0.1],
    [174, 44100, 0.05],
    [90, 44100, 0.6],
    [140, 44100, 0.2],
  ];
  for (const [bpm, fs, off] of cases) {
    it(`${bpm} BPM(${fs}Hz)`, () => {
      const r = run(beat(fs, bpm, 60, off), fs);
      expect(Math.abs(r.bpm - bpm), JSON.stringify(r)).toBeLessThanOrEqual(0.05);
      const period = 60 / bpm;
      // 첫 박 위치 오차 ±15ms(박 단위로 접어서 비교)
      const d = (((r.firstBeatSec - off) % period) + period) % period;
      expect(Math.min(d, period - d), JSON.stringify(r)).toBeLessThan(0.015);
    });
  }

  it('마디 첫 박: 강조된 박을 찾는다', () => {
    const fs = 44100;
    const bpm = 126;
    const period = 60 / bpm;
    // 첫 박은 0.2초, 마디 첫 박은 세 번째 박
    const r = run(beat(fs, bpm, 60, 0.2, 2), fs);
    expect(Math.abs(r.downbeatSec - (0.2 + 2 * period))).toBeLessThan(0.02);
  });

  it('짧은 소리는 감지하지 않는다', () => {
    expect(detectTempo(onsetEnvelope(resampleTo(beat(44100, 128, 2, 0.1), 44100)))).toBeUndefined();
  });

  it('6분 곡 BPM이 3초 안에', () => {
    const fs = 44100;
    const x = beat(fs, 127, 360, 0.3);
    const t0 = performance.now();
    const r = run(x, fs);
    expect(r.bpm).toBeCloseTo(127, 1);
    expect(performance.now() - t0).toBeLessThan(3000);
  });
});
