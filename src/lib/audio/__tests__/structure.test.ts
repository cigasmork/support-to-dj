import { describe, expect, it } from 'vitest';
import { detectTempo, onsetEnvelope, resampleTo, ANALYSIS_RATE } from '../rhythm';
import { detectStructure } from '../structure';

type Part = { bars: number; kick: boolean; hat: boolean; bass: boolean; pad: number };

/** 구간별로 악기를 켜고 끈 합성 곡(128 BPM). pad는 패드 음량 */
function arrange(parts: Part[], bpm = 128, fs = 22050, offset = 0.25): Float32Array {
  const beat = 60 / bpm;
  const total = parts.reduce((a, p) => a + p.bars, 0);
  const n = Math.round((offset + total * 4 * beat + 1) * fs);
  const x = new Float32Array(n);
  let seed = 11;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  let bar = 0;
  for (const p of parts) {
    for (let b = 0; b < p.bars; b++, bar++) {
      for (let j = 0; j < 4; j++) {
        const t0 = offset + (bar * 4 + j) * beat;
        const s0 = Math.round(t0 * fs);
        if (p.kick)
          for (let i = 0; i < fs * 0.25 && s0 + i < n; i++) {
            const t = i / fs;
            x[s0 + i] += 0.8 * Math.sin(2 * Math.PI * (55 + 90 * Math.exp(-t * 40)) * t) * Math.exp(-t * 10);
          }
        if (p.hat) {
          const h0 = Math.round((t0 + beat / 2) * fs);
          for (let i = 0; i < fs * 0.04 && h0 + i < n; i++) x[h0 + i] += 0.2 * rnd() * Math.exp((-i / fs) * 90);
        }
        if (p.bass) {
          const b0 = Math.round((t0 + beat / 2) * fs);
          for (let i = 0; i < beat * 0.45 * fs && b0 + i < n; i++) x[b0 + i] += 0.3 * Math.sin((2 * Math.PI * 110 * i) / fs);
        }
      }
      if (p.pad) {
        const s0 = Math.round((offset + bar * 4 * beat) * fs);
        const len = Math.round(4 * beat * fs);
        for (let i = 0; i < len && s0 + i < n; i++) {
          const t = (s0 + i) / fs;
          x[s0 + i] += p.pad * (Math.sin(2 * Math.PI * 220 * t) + 0.7 * Math.sin(2 * Math.PI * 261.6 * t) + 0.6 * Math.sin(2 * Math.PI * 329.6 * t));
        }
      }
    }
  }
  return x;
}

describe('곡 구조와 오토 큐', () => {
  const parts: Part[] = [
    { bars: 16, kick: true, hat: true, bass: false, pad: 0 }, // 인트로
    { bars: 32, kick: true, hat: true, bass: true, pad: 0.12 }, // 메인
    { bars: 16, kick: false, hat: false, bass: false, pad: 0.12 }, // 브레이크
    { bars: 32, kick: true, hat: true, bass: true, pad: 0.15 }, // 드롭
    { bars: 8, kick: false, hat: false, bass: false, pad: 0.1 }, // 브레이크 2
    { bars: 16, kick: true, hat: true, bass: true, pad: 0.15 }, // 드롭 2
    { bars: 16, kick: true, hat: true, bass: false, pad: 0 }, // 아웃트로
  ];
  const fs = 22050;
  const x = arrange(parts, 128, fs);
  const small = resampleTo(x, fs);
  const on = onsetEnvelope(small);
  const tempo = detectTempo(on)!;
  const r = detectStructure(small, ANALYSIS_RATE, on, tempo, -9)!;

  it('템포와 첫 다운비트', () => {
    expect(tempo.bpm).toBe(128);
    expect(Math.abs(tempo.downbeatSec - 0.25)).toBeLessThan(0.02);
  });

  it('구간', () => {
    expect(r.sections.map((s) => [s.type, s.startBar, s.bars])).toEqual([
      ['intro', 0, 16],
      ['main', 16, 32],
      ['break', 48, 16],
      ['drop', 64, 32],
      ['break', 96, 8],
      ['drop', 104, 16],
      ['outro', 120, 16],
    ]);
  });

  it('핫큐 A~F', () => {
    expect(r.cues.map((c) => [String.fromCharCode(65 + c.slot), c.label, c.bar])).toEqual([
      ['A', '시작', 0],
      ['B', '인트로 끝', 16],
      ['C', '브레이크', 48],
      ['D', '드롭', 64],
      ['E', '드롭 2', 104],
      ['F', '아웃트로', 120],
    ]);
    const barSec = (60 / 128) * 4;
    expect(r.cues[3].sec).toBeCloseTo(0.25 + 64 * barSec, 1);
  });

  it('에너지는 1~10', () => {
    expect(r.energy).toBeGreaterThanOrEqual(1);
    expect(r.energy).toBeLessThanOrEqual(10);
  });

  it('킥이 없는 곡은 구간을 나누지 않는다', () => {
    const amb = arrange([{ bars: 48, kick: false, hat: false, bass: false, pad: 0.1 }, { bars: 8, kick: false, hat: true, bass: false, pad: 0.1 }]);
    const s2 = resampleTo(amb, fs);
    const o2 = onsetEnvelope(s2);
    const t2 = detectTempo(o2);
    const r2 = t2 ? detectStructure(s2, ANALYSIS_RATE, o2, t2, -20) : undefined;
    if (r2) expect(r2.cues.filter((c) => c.slot > 0)).toEqual([]);
  });
});
