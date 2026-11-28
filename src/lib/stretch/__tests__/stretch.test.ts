import { describe, expect, it } from 'vitest';
import { FFT, hann } from '../../audio/fft';
import { pitchTempo, resample, timeStretch } from '../vocoder';

const fs = 44100;
const sine = (hz: number, sec: number, amp = 0.5) => Float32Array.from({ length: Math.round(fs * sec) }, (_, i) => amp * Math.sin((2 * Math.PI * hz * i) / fs));

/** 가운데 부분의 주된 주파수(FFT 봉우리 + 포물선 보간) */
function peakHz(x: Float32Array): number {
  const n = 16384;
  const s = Math.floor((x.length - n) / 2);
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  const w = hann(n);
  for (let i = 0; i < n; i++) re[i] = x[s + i] * w[i];
  new FFT(n).transform(re, im);
  let bi = 1;
  let best = 0;
  const mag = (k: number) => Math.hypot(re[k], im[k]);
  for (let k = 1; k < n / 2; k++) if (mag(k) > best) [best, bi] = [mag(k), k];
  const a = mag(bi - 1),
    b = mag(bi),
    c = mag(bi + 1);
  return ((bi + (0.5 * (a - c)) / (a - 2 * b + c)) * fs) / n;
}

const rms = (x: Float32Array, s = 0, e = x.length) => {
  let t = 0;
  for (let i = s; i < e; i++) t += x[i] * x[i];
  return Math.sqrt(t / (e - s));
};

describe('시간 늘이기(음높이 그대로)', () => {
  for (const alpha of [1.25, 0.8, 1.05]) {
    it(`× ${alpha}: 길이 × ${alpha}, 440Hz 그대로, 음량 유지`, () => {
      const x = sine(440, 3);
      const [y] = timeStretch([x], alpha);
      expect(y.length).toBe(Math.round(x.length * alpha));
      expect(Math.abs(peakHz(y) - 440)).toBeLessThan(1);
      const mid = Math.floor(y.length / 2);
      expect(rms(y, mid - 10000, mid + 10000) / rms(x)).toBeGreaterThan(0.9);
      expect(rms(y, mid - 10000, mid + 10000) / rms(x)).toBeLessThan(1.1);
    });
  }

  it('클릭(타격음): 간격이 α배로, 타격이 번지지 않는다', () => {
    const x = new Float32Array(fs * 4);
    const period = Math.round(fs * 0.5);
    for (let p = fs * 0.25; p < x.length; p += period) for (let i = 0; i < 200; i++) x[p + i] = Math.exp(-i / 30) * Math.sin(i * 0.9);
    const alpha = 1.2;
    const [y] = timeStretch([x], alpha);
    // 봉우리 위치: 4개 이상, 간격 ≈ 0.6초
    const env = Float32Array.from(y, Math.abs);
    const peaks: number[] = [];
    for (let i = 0; i < env.length; i++) {
      if (env[i] > 0.3 && (!peaks.length || i - peaks[peaks.length - 1] > fs * 0.2)) peaks.push(i);
    }
    expect(peaks.length).toBeGreaterThanOrEqual(5);
    const gaps = peaks.slice(1).map((p, i) => (p - peaks[i]) / fs);
    for (const g of gaps.slice(0, 4)) expect(Math.abs(g - 0.5 * alpha)).toBeLessThan(0.03);
  });

  it('스테레오: 좌우가 같으면 결과도 같다(위상 차이 유지)', () => {
    const x = sine(330, 2);
    const [l, r] = timeStretch([x, x.slice()], 1.1);
    let d = 0;
    for (let i = 0; i < l.length; i++) d = Math.max(d, Math.abs(l[i] - r[i]));
    expect(d).toBeLessThan(1e-5);
  });
});

describe('피치 변경(길이 그대로)', () => {
  it('+2반음: 440 → 493.9Hz, 길이 그대로', () => {
    const x = sine(440, 3);
    const [y] = pitchTempo([x], { semitones: 2, tempo: 1 });
    expect(Math.abs(y.length - x.length)).toBeLessThanOrEqual(2);
    expect(Math.abs(peakHz(y) - 440 * Math.pow(2, 2 / 12))).toBeLessThan(1.5);
  });
  it('−3반음 + 템포 1.1배: 370Hz, 길이 ÷ 1.1', () => {
    const x = sine(440, 3);
    const [y] = pitchTempo([x], { semitones: -3, tempo: 1.1 });
    expect(Math.abs(y.length - x.length / 1.1)).toBeLessThan(5);
    expect(Math.abs(peakHz(y) - 440 * Math.pow(2, -3 / 12))).toBeLessThan(1.5);
  });
  it('리샘플: 진폭이 유지되고 빠르게 읽으면 대역을 줄여 접힘이 없다', () => {
    const x = sine(1000, 1);
    const y = resample(x, 1.5);
    expect(Math.abs(peakHz(y) - 1500)).toBeLessThan(1);
    expect(rms(y, 2000, y.length - 2000) / rms(x)).toBeGreaterThan(0.95);
    // 20kHz 사인을 1.5배로 읽으면 30kHz(나이퀴스트 밖) → 거의 사라져야 한다
    expect(rms(resample(sine(20000, 1), 1.5), 2000, 20000)).toBeLessThan(0.02);
  });
});

describe('속도', () => {
  it('1분 스테레오 +1반음이 6초 안에', () => {
    const x = sine(220, 60, 0.3);
    const t0 = performance.now();
    pitchTempo([x, x.slice()], { semitones: 1, tempo: 1 });
    expect(performance.now() - t0).toBeLessThan(6000);
  }, 60000);
});
