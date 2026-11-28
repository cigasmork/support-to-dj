import { describe, expect, it } from 'vitest';
import { detectChords } from '../chords';
import { resampleTo } from '../rhythm';

const NOTE: Record<string, number> = { C: 0, 'C#': 1, D: 2, Eb: 3, E: 4, F: 5, 'F#': 6, G: 7, Ab: 8, A: 9, Bb: 10, B: 11 };

/** 마디마다 코드 하나(4박), 화음(배음 4개) + 베이스 + 선택적으로 킥·하이햇 */
function song(chords: string[], bpm: number, reps: number, drums = false, fs = 22050, offset = 0.3): Float32Array {
  const beat = 60 / bpm;
  const bars = chords.length * reps;
  const n = Math.round((offset + bars * 4 * beat + 0.5) * fs);
  const x = new Float32Array(n);
  let seed = 3;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  for (let b = 0; b < bars; b++) {
    const name = chords[b % chords.length];
    const m = name.match(/^([A-G](?:#|b)?)(m?)$/)!;
    const root = NOTE[m[1]];
    const tones = [root, root + (m[2] ? 3 : 4), root + 7];
    const s0 = Math.round((offset + b * 4 * beat) * fs);
    const len = Math.round(4 * beat * fs);
    for (let i = 0; i < len && s0 + i < n; i++) {
      const t = i / fs;
      let v = 0;
      for (const p of tones) {
        const hz = 261.63 * Math.pow(2, p / 12);
        for (let h = 1; h <= 4; h++) v += (0.1 / h) * Math.sin(2 * Math.PI * hz * h * t);
      }
      v += 0.2 * Math.sin(2 * Math.PI * 65.41 * Math.pow(2, root / 12) * t);
      x[s0 + i] += v * Math.min(1, i / 300, (len - i) / 300);
    }
    if (drums)
      for (let j = 0; j < 4; j++) {
        const k0 = s0 + Math.round(j * beat * fs);
        for (let i = 0; i < fs * 0.2 && k0 + i < n; i++) x[k0 + i] += 0.6 * Math.sin(2 * Math.PI * (55 + 90 * Math.exp((-i / fs) * 40)) * (i / fs)) * Math.exp((-i / fs) * 12);
        const h0 = k0 + Math.round((beat / 2) * fs);
        for (let i = 0; i < fs * 0.03 && h0 + i < n; i++) x[h0 + i] += 0.15 * rnd();
      }
  }
  return x;
}

/** 박마다 정답 코드와 비교한 정확도 */
function accuracy(segs: { chord: string; startSec: number; endSec: number }[], chords: string[], bpm: number, offset = 0.3): number {
  const beat = 60 / bpm;
  let ok = 0;
  let n = 0;
  for (let b = 0; ; b++) {
    const t = offset + (b + 0.5) * beat;
    const bar = Math.floor(b / 4);
    const seg = segs.find((s) => t >= s.startSec && t < s.endSec);
    if (!seg) break;
    n++;
    if (seg.chord === chords[bar % chords.length]) ok++;
  }
  return ok / n;
}

describe('코드 인식', () => {
  const fs = 22050;
  const run = (chords: string[], bpm: number, drums: boolean) => {
    const x = resampleTo(song(chords, bpm, 4, drums, fs), fs);
    return detectChords(x, { beatSec: 60 / bpm, firstBeatSec: 0.3, downbeatSec: 0.3 })!;
  };

  it('Am–F–C–G(124 BPM): 박 단위 정확도 90% 이상, 반복 진행', () => {
    const chords = ['Am', 'F', 'C', 'G'];
    const r = run(chords, 124, false);
    expect(accuracy(r.segments, chords, 124)).toBeGreaterThan(0.9);
    expect(r.progression).toEqual(chords);
    expect(r.repeats).toBe(4);
  });

  it('드럼이 섞여도(128 BPM, Dm–Bb–F–C)', () => {
    const chords = ['Dm', 'Bb', 'F', 'C'];
    const r = run(chords, 128, true);
    expect(accuracy(r.segments, chords, 128)).toBeGreaterThan(0.85);
    expect(r.progression).toEqual(chords);
  });

  it('장·단조와 반음 차이를 가른다(E–C#m–A–B)', () => {
    const chords = ['E', 'C#m', 'A', 'B'];
    const r3 = run(chords, 120, false);
    expect(accuracy(r3.segments, chords, 120)).toBeGreaterThan(0.9);
  });

  it('소리가 없으면 코드 없음', () => {
    const r = detectChords(new Float32Array(11025 * 8), { beatSec: 0.5 });
    expect(r?.segments.every((s) => s.chord === 'N')).toBe(true);
  });
});
