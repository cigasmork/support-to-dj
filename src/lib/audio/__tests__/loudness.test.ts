import { describe, expect, it } from 'vitest';
import { measureLoudness } from '../loudness';

/** dBFS(피크) 레벨의 사인파 구간들을 이어 붙인 스테레오 신호 */
function tones(fs: number, parts: { db: number; sec: number; hz?: number }[], phase = 0): Float32Array[] {
  const n = parts.reduce((a, p) => a + Math.round(p.sec * fs), 0);
  const x = new Float32Array(n);
  let o = 0;
  for (const p of parts) {
    const a = Math.pow(10, p.db / 20);
    const hz = p.hz ?? 1000;
    const len = Math.round(p.sec * fs);
    for (let i = 0; i < len; i++) x[o + i] = a * Math.sin((2 * Math.PI * hz * (o + i)) / fs + phase);
    o += len;
  }
  return [x, x.slice()];
}

describe('EBU Tech 3341 (통합 음량, ±0.1 LU)', () => {
  for (const fs of [44100, 48000]) {
    it(`${fs}Hz: 1kHz −23 dBFS → −23 LUFS, −33 → −33`, () => {
      expect(measureLoudness(tones(fs, [{ db: -23, sec: 20 }]), fs).integrated).toBeCloseTo(-23, 1);
      expect(measureLoudness(tones(fs, [{ db: -33, sec: 20 }]), fs).integrated).toBeCloseTo(-33, 1);
    });
  }
  it('상대 게이트: −36 / −23 / −36 dBFS(10/60/10초) → −23', () => {
    const r = measureLoudness(tones(48000, [{ db: -36, sec: 10 }, { db: -23, sec: 60 }, { db: -36, sec: 10 }]), 48000);
    expect(Math.abs(r.integrated + 23)).toBeLessThan(0.1);
  });
  it('4번: −72 / −36 / −23 / −36 / −72 dBFS(10/10/60/10/10초) → −23', () => {
    const r = measureLoudness(
      tones(48000, [{ db: -72, sec: 10 }, { db: -36, sec: 10 }, { db: -23, sec: 60 }, { db: -36, sec: 10 }, { db: -72, sec: 10 }]),
      48000,
    );
    expect(Math.abs(r.integrated + 23)).toBeLessThan(0.1);
  });
  it('5번: −26 / −20 / −26 dBFS(20/20.1/20초) → −23', () => {
    const r = measureLoudness(tones(48000, [{ db: -26, sec: 20 }, { db: -20, sec: 20.1 }, { db: -26, sec: 20 }]), 48000);
    expect(Math.abs(r.integrated + 23)).toBeLessThan(0.1);
  });
  it('무음은 −Infinity', () => {
    expect(measureLoudness([new Float32Array(48000 * 5)], 48000).integrated).toBe(-Infinity);
  });
});

describe('EBU Tech 3342 (음량 범위 LRA, ±1 LU)', () => {
  const cases: [number, number, number][] = [
    [-20, -30, 10],
    [-20, -15, 5],
    [-40, -20, 20],
  ];
  for (const [a, b, lra] of cases) {
    it(`${a} dBFS 20초 + ${b} dBFS 20초 → LRA ${lra}`, () => {
      const r = measureLoudness(tones(48000, [{ db: a, sec: 20 }, { db: b, sec: 20 }]), 48000);
      expect(Math.abs(r.lra - lra)).toBeLessThan(1);
    });
  }
});

describe('트루 피크(EBU Tech 3341 15~19번 계열)', () => {
  it('fs/4 사인을 45° 어긋나게: 샘플 피크는 −3dB 낮지만 트루 피크는 원래 레벨', () => {
    const fs = 48000;
    const r = measureLoudness(tones(fs, [{ db: -6, sec: 2, hz: fs / 4 }], Math.PI / 4), fs);
    expect(r.samplePeakDb).toBeCloseTo(-9.01, 1);
    expect(r.truePeakDb).toBeGreaterThan(-6.4);
    expect(r.truePeakDb).toBeLessThan(-5.8);
  });
  it('저음 사인은 샘플 피크와 트루 피크가 거의 같다', () => {
    const r = measureLoudness(tones(44100, [{ db: -1, sec: 2, hz: 100 }]), 44100);
    expect(Math.abs(r.truePeakDb - r.samplePeakDb)).toBeLessThan(0.05);
  });
});

describe('속도', () => {
  it('6분 스테레오 44.1kHz가 2초 안에', () => {
    const fs = 44100;
    const n = fs * 360;
    const x = new Float32Array(n);
    let seed = 1;
    for (let i = 0; i < n; i++) {
      seed = (seed * 16807) % 2147483647;
      x[i] = ((seed / 2147483647) * 2 - 1) * 0.3 * Math.sin(i / 20000);
    }
    const t0 = performance.now();
    const r = measureLoudness([x, x.slice()], fs);
    const ms = performance.now() - t0;
    expect(Number.isFinite(r.integrated)).toBe(true);
    expect(ms).toBeLessThan(2000);
  });
});
