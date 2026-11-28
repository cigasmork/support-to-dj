import { describe, expect, it } from 'vitest';
import { detectKey } from '../key';
import { ANALYSIS_RATE, resampleTo } from '../rhythm';

const NOTE: Record<string, number> = { C: 0, 'C#': 1, Db: 1, D: 2, Eb: 3, E: 4, F: 5, 'F#': 6, Gb: 6, G: 7, Ab: 8, A: 9, Bb: 10, B: 11 };

/**
 * 코드 진행 4번 반복. 첫 코드(으뜸화음)는 4초, 나머지는 2초: 실제 곡처럼 중심음이 드러나게.
 * 화음은 배음 4개, 베이스는 근음 두 옥타브 아래. cents로 튜닝을 어긋나게.
 */
function progression(chords: string[], fs = 44100, cents = 0, noise = 0.02): Float32Array {
  const durs = chords.map((_, i) => (i === 0 ? 4 : 2));
  const cycle = durs.reduce((a, b) => a + b, 0);
  const n = cycle * fs * 4;
  const x = new Float32Array(n);
  let seed = 5;
  const tuneMul = Math.pow(2, cents / 1200);
  chords.forEach((name, ci) => {
    const m = name.match(/^([A-G](?:#|b)?)(m?)$/)!;
    const root = NOTE[m[1]];
    const minor = m[2] === 'm';
    const tones = [root, root + (minor ? 3 : 4), root + 7];
    const sec = durs[ci];
    const before = durs.slice(0, ci).reduce((a, b) => a + b, 0);
    for (let rep = 0; rep < 4; rep++) {
      const start = (rep * cycle + before) * fs;
      for (let i = 0; i < sec * fs; i++) {
        const t = i / fs;
        let v = 0;
        for (const p of tones) {
          const hz = 261.63 * Math.pow(2, p / 12) * tuneMul;
          for (let h = 1; h <= 4; h++) v += (0.12 / h) * Math.sin(2 * Math.PI * hz * h * t);
        }
        v += 0.25 * Math.sin(2 * Math.PI * 65.41 * Math.pow(2, root / 12) * tuneMul * t);
        seed = (seed * 16807) % 2147483647;
        v += noise * ((seed / 2147483647) * 2 - 1);
        x[start + i] = v * Math.min(1, i / 400, (sec * fs - i) / 400);
      }
    }
  });
  return x;
}

const key = (chords: string[], cents = 0) => detectKey(resampleTo(progression(chords, 44100, cents), 44100), ANALYSIS_RATE)!;

describe('키 감지', () => {
  const cases: [string[], string][] = [
    [['Am', 'F', 'C', 'G'], '8A'],
    [['C', 'G', 'Am', 'F'], '8B'],
    [['F#m', 'D', 'A', 'E'], '11A'],
    [['Eb', 'Bb', 'Cm', 'Ab'], '5B'],
    [['Dm', 'Bb', 'F', 'C'], '7A'],
    [['G', 'D', 'Em', 'C'], '9B'],
  ];
  for (const [chords, cam] of cases) {
    it(`${chords.join('–')} → ${cam}`, () => {
      const r = key(chords);
      expect(r.camelot, JSON.stringify({ ...r, chroma: undefined })).toBe(cam);
    });
  }

  it('튜닝이 30센트 높아도', () => {
    const r = key(['Am', 'F', 'C', 'G'], 30);
    expect(r.camelot).toBe('8A');
    expect(Math.abs(r.tuningCents - 30)).toBeLessThan(8);
  });

  it('너무 짧거나 소리가 없으면 감지하지 않는다', () => {
    expect(detectKey(new Float32Array(ANALYSIS_RATE * 10))).toBeUndefined();
  });
});
