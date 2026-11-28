import { describe, expect, it } from 'vitest';
import { analyzeSpectrum } from '../spectrum';
import { estimateFromCutoff, judgeQuality } from '../quality';

/** 무작위 주파수 사인파 여러 개. maxHz 위로는 아무것도 없다(인코더 저역 통과 흉내). tilt: 고역으로 갈수록 줄이는 정도 */
function partials(fs: number, sec: number, maxHz: number, tilt = 0.6, count = 220, seed = 7): Float32Array {
  const n = Math.round(fs * sec);
  const x = new Float32Array(n);
  let s = seed;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let j = 0; j < count; j++) {
    const f = 40 * Math.pow(maxHz / 40, rnd()) * (j % 3 === 0 ? 1 : 1); // 로그 분포
    const hz = Math.min(maxHz, f + rnd() * 30);
    const amp = Math.pow(1000 / Math.max(hz, 1000), tilt) * 0.02;
    const ph = rnd() * 2 * Math.PI;
    const w = (2 * Math.PI * hz) / fs;
    for (let i = 0; i < n; i++) x[i] += amp * Math.sin(w * i + ph);
  }
  return x;
}

describe('차단 주파수', () => {
  const fs = 44100;
  it('16kHz에서 잘린 신호(128kbps 흉내)', () => {
    const r = analyzeSpectrum(partials(fs, 8, 16000), fs);
    expect(r.sharp).toBe(true);
    expect(Math.abs(r.cutoffHz - 16000)).toBeLessThanOrEqual(300);
    expect(r.dropDb).toBeGreaterThan(40);
  });
  it('19kHz에서 잘린 신호(192kbps 흉내)', () => {
    const r = analyzeSpectrum(partials(fs, 8, 19000), fs);
    expect(r.sharp).toBe(true);
    expect(Math.abs(r.cutoffHz - 19000)).toBeLessThanOrEqual(300);
  });
  it('22kHz까지 서서히 줄어드는 신호(무손실 흉내)는 절벽이 없다', () => {
    // 잡음을 1차 저역 필터(옥타브당 6dB)에 통과: 실제 음악처럼 고역이 빈틈없이 서서히 줄어든다
    const n = fs * 8;
    const x = new Float32Array(n);
    let seed = 3;
    let y = 0;
    const a = 1 - Math.exp((-2 * Math.PI * 2000) / fs);
    for (let i = 0; i < n; i++) {
      seed = (seed * 16807) % 2147483647;
      y += a * ((seed / 2147483647) * 2 - 1 - y);
      x[i] = y * 0.5;
    }
    const r = analyzeSpectrum(x, fs);
    expect(r.sharp).toBe(false);
    expect(r.cutoffHz).toBeGreaterThan(20000);
  });
  it('스펙트로그램 크기', () => {
    const r = analyzeSpectrum(partials(fs, 2, 16000, 0.6, 40), fs);
    expect(r.spectrogram.length).toBe(360 * 160);
    expect(r.nyquist).toBe(22050);
  });
});

describe('판정', () => {
  const base = { sampleRate: 44100 };
  it('차단 주파수 → 원래 음질 추정', () => {
    expect(estimateFromCutoff(16000, true)).toBe('128kbps 수준');
    expect(estimateFromCutoff(19000, true)).toBe('192kbps 안팎');
    expect(estimateFromCutoff(20000, true)).toBe('320kbps 수준');
    expect(estimateFromCutoff(16000, false)).toBe('320kbps 또는 무손실 수준');
  });
  it('MP3 320인데 16kHz 절벽 → 가짜 가능성 높음', () => {
    const r = judgeQuality({ ...base, container: 'mp3', lossless: false, kbps: 320, cutoffHz: 16000, sharp: true });
    expect(r.verdict).toBe('fake');
    expect(r.reasons.join(' ')).toContain('가짜 320');
  });
  it('MP3 320인데 19kHz → 의심, 20kHz → 정상', () => {
    expect(judgeQuality({ ...base, container: 'mp3', lossless: false, kbps: 320, cutoffHz: 18800, sharp: true }).verdict).toBe('suspect');
    expect(judgeQuality({ ...base, container: 'mp3', lossless: false, kbps: 320, cutoffHz: 20000, sharp: true }).verdict).toBe('ok');
  });
  it('WAV인데 16kHz 절벽 → 가짜, 20kHz → 의심, 절벽 없음 → 정상', () => {
    expect(judgeQuality({ ...base, container: 'wav', lossless: true, cutoffHz: 16000, sharp: true }).verdict).toBe('fake');
    expect(judgeQuality({ ...base, container: 'wav', lossless: true, cutoffHz: 20100, sharp: true }).verdict).toBe('suspect');
    expect(judgeQuality({ ...base, container: 'flac', lossless: true, cutoffHz: 22000, sharp: false }).verdict).toBe('ok');
    expect(judgeQuality({ ...base, container: 'flac', lossless: true, cutoffHz: 21900, sharp: true }).verdict).toBe('ok');
  });
  it('24비트인데 16비트만 씀 → 의심, 96kHz인데 22kHz 위 비어 있음 → 의심', () => {
    expect(judgeQuality({ ...base, container: 'wav', lossless: true, cutoffHz: 22000, sharp: false, bits: 24, usedBits: 16 }).verdict).toBe('suspect');
    const hi = judgeQuality({ sampleRate: 96000, container: 'flac', lossless: true, cutoffHz: 22000, sharp: true });
    expect(hi.verdict).toBe('suspect');
    expect(hi.reasons.join(' ')).toContain('96kHz');
  });
  it('Opus·OGG는 비트레이트를 차단 주파수로 추정하지 않는다', () => {
    const r = judgeQuality({ ...base, sampleRate: 48000, container: 'webm', lossless: false, kbps: 96, cutoffHz: 20400, sharp: true });
    expect(r.verdict).toBe('ok');
    expect(r.estimate).toContain('추정하지 않아요');
    expect(r.reasons.join(' ')).toContain('96kbps');
  });
  it('원래 낮은 비트레이트 파일은 판정은 정상이지만 안내', () => {
    const r = judgeQuality({ ...base, container: 'mp3', lossless: false, kbps: 128, cutoffHz: 16000, sharp: true });
    expect(r.verdict).toBe('ok');
    expect(r.reasons.join(' ')).toContain('128kbps예요');
  });
});
