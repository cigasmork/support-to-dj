import { describe, expect, it } from 'vitest';
import { chunkWeight, planChunks, separate, type SeparateModel } from '../chunk';
import { istft, stft } from '../stft';

const noise = (n: number, seed = 1) => {
  const x = new Float32Array(n);
  let s = seed;
  for (let i = 0; i < n; i++) {
    s = (s * 16807) % 2147483647;
    x[i] = (s / 2147483647) * 2 - 1;
  }
  return x;
};

describe('조각 나누기', () => {
  it('전체를 덮고, 마지막 조각은 짧을 수 있다', () => {
    expect(planChunks(1000, 400, 100)).toEqual([
      { start: 0, length: 400 },
      { start: 300, length: 400 },
      { start: 600, length: 400 },
    ]);
    expect(planChunks(250, 400, 100)).toEqual([{ start: 0, length: 250 }]);
    expect(planChunks(1050, 400, 100).at(-1)).toEqual({ start: 900, length: 150 });
  });
  it('겹친 곳의 가중치 합은 늘 양수', () => {
    expect(chunkWeight(0, 400, 100, true, false)).toBe(1);
    expect(chunkWeight(0, 400, 100, false, false)).toBeCloseTo(1 / 101);
    expect(chunkWeight(399, 400, 100, false, false)).toBeCloseTo(1 / 101);
    expect(chunkWeight(399, 400, 100, false, true)).toBe(1);
  });
});

describe('조각 처리 → 이어 붙이기', () => {
  // 입력을 그대로 내보내는 "모델"과, 왼쪽/오른쪽을 두 스템으로 나누는 "모델"
  const identity = (chunk: number, overlap: number): SeparateModel => ({
    name: 'identity',
    stems: ['a', 'b'],
    sampleRate: 44100,
    chunk,
    overlap,
    run: async ([l, r]) => [
      [l, r],
      [r.map((v) => v * 0.5), l.map((v) => v * 0.5)],
    ],
  });

  it('입력이 그대로면 원래 신호가 정확히 되살아난다(조각 경계 포함)', async () => {
    const L = noise(10007, 3);
    const R = noise(10007, 5);
    const progress: number[] = [];
    const [a, b] = await separate([L, R], identity(1024, 256), (p) => progress.push(p.done));
    for (let i = 0; i < L.length; i++) {
      expect(Math.abs(a[0][i] - L[i])).toBeLessThan(1e-5);
      expect(Math.abs(b[1][i] - L[i] * 0.5)).toBeLessThan(1e-5);
    }
    expect(progress.at(-1)).toBe(planChunks(10007, 1024, 256).length);
  });

  it('모노 입력은 양쪽 채널로 쓴다, 취소할 수 있다', async () => {
    const m = noise(3000);
    const [a] = await separate([m], identity(1000, 100));
    expect(a[1][1234]).toBeCloseTo(m[1234], 5);
    const ac = new AbortController();
    ac.abort();
    await expect(separate([m], identity(1000, 100), undefined, ac.signal)).rejects.toThrow('취소');
  });
});

describe('STFT / 역STFT', () => {
  it('바꾸지 않으면 원래 신호(오차 < 1e-5)', () => {
    const x = noise(44100);
    const y = istft(stft(x, 4096, 1024), x.length);
    let err = 0;
    for (let i = 0; i < x.length; i++) err = Math.max(err, Math.abs(x[i] - y[i]));
    expect(err).toBeLessThan(1e-5);
  });
  it('주파수 마스크: 1kHz 사인과 8kHz 사인을 가른다', () => {
    const fs = 44100;
    const n = fs;
    const lo = Float32Array.from({ length: n }, (_, i) => Math.sin((2 * Math.PI * 1000 * i) / fs));
    const hi = Float32Array.from({ length: n }, (_, i) => 0.5 * Math.sin((2 * Math.PI * 8000 * i) / fs));
    const mix = lo.map((v, i) => v + hi[i]);
    const s = stft(mix);
    const bins = s.n / 2 + 1;
    const cut = Math.round((4000 / fs) * s.n);
    for (let f = 0; f < s.frames; f++)
      for (let k = cut; k < bins; k++) {
        s.re[f * bins + k] = 0;
        s.im[f * bins + k] = 0;
      }
    const y = istft(s, n);
    let err = 0;
    for (let i = 4096; i < n - 4096; i++) err = Math.max(err, Math.abs(y[i] - lo[i]));
    expect(err).toBeLessThan(0.01);
  });
});

describe('스템 → WAV', () => {
  it('24비트로 쓰고 다시 읽으면 같고, 넘친 샘플은 센다', async () => {
    const { floatToWav } = await import('../wav');
    const { decodeWav } = await import('../../flac/wav');
    const l = Float32Array.from([0, 0.5, -0.5, 1.2, -1.2]);
    const r = floatToWav([l, l], 48000, 24);
    expect(r.clipped).toBe(4); // 양쪽 채널 2개씩
    const d = decodeWav(r.bytes);
    expect(d.header).toMatchObject({ sampleRate: 48000, channels: 2, sourceBits: 24 });
    expect(d.pcm.channels[0][1]).toBe(Math.round(0.5 * 8388607));
  });
});
