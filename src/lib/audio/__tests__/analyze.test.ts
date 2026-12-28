import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { encodeWav } from '../../flac/wav';
import { decodeAiff } from '../aiff';
import { analyzeDecoded, decodeLossless, pcmToFloat, sniffSampleRate } from '../analyze';
import { penalties } from '../platforms';

function aiffBytes(rate: number, bits: number, frames: number[][]): Uint8Array {
  const ch = frames.length;
  const n = frames[0].length;
  const bps = bits / 8;
  const data = new Uint8Array(n * ch * bps);
  let p = 0;
  for (let i = 0; i < n; i++)
    for (let c = 0; c < ch; c++) {
      const v = frames[c][i];
      for (let b = bps - 1; b >= 0; b--) data[p++] = (v >> (b * 8)) & 0xff;
    }
  // 80비트 확장 실수
  const ext = new Uint8Array(10);
  const e = Math.floor(Math.log2(rate));
  const v = 16383 + e;
  ext[0] = v >> 8;
  ext[1] = v & 0xff;
  // 가수부: 정수 샘플레이트를 최상위 비트가 1이 되도록 민 64비트 값
  let r = BigInt(rate) << BigInt(63 - e);
  for (let i = 9; i >= 2; i--) {
    ext[i] = Number(r & 0xffn);
    r >>= 8n;
  }
  const comm = new Uint8Array(26);
  const cdv = new DataView(comm.buffer);
  comm.set([0x43, 0x4f, 0x4d, 0x4d]);
  cdv.setUint32(4, 18);
  cdv.setUint16(8, ch);
  cdv.setUint32(10, n);
  cdv.setUint16(14, bits);
  comm.set(ext, 16);
  const ssnd = new Uint8Array(16 + data.length);
  const sdv = new DataView(ssnd.buffer);
  ssnd.set([0x53, 0x53, 0x4e, 0x44]);
  sdv.setUint32(4, 8 + data.length);
  ssnd.set(data, 16);
  const out = new Uint8Array(12 + comm.length + ssnd.length);
  const odv = new DataView(out.buffer);
  out.set([0x46, 0x4f, 0x52, 0x4d]);
  odv.setUint32(4, out.length - 8);
  out.set([0x41, 0x49, 0x46, 0x46], 8);
  out.set(comm, 12);
  out.set(ssnd, 12 + comm.length);
  return out;
}

describe('디코딩', () => {
  it('지속 단일음은 BPM과 장단조를 확정하지 않는다', () => {
    const fs = 11025;
    const channel = Float32Array.from({ length: fs * 8 }, (_, i) => 0.2 * Math.sin(2 * Math.PI * 440 * i / fs));
    const r = analyzeDecoded({ sampleRate: fs, channels: [channel] }, { name: 'tone.wav', size: channel.length * 2, lossless: true });
    expect(r.tempo).toBeUndefined();
    expect(r.key).toBeUndefined();
  });
  it('AIFF 16/24비트, 빅엔디언, 80비트 샘플레이트', () => {
    const l = [0, 1000, -1000, 32767, -32768];
    const pcm = decodeAiff(aiffBytes(44100, 16, [l, l.map((x) => -x)]));
    expect(pcm.sampleRate).toBe(44100);
    expect(Array.from(pcm.channels[0])).toEqual(l);
    expect(Array.from(pcm.channels[1])).toEqual([0, -1000, 1000, -32767, 32768 - 65536]);
    const p24 = decodeAiff(aiffBytes(96000, 24, [[8388607, -8388608, 5]]));
    expect(p24).toMatchObject({ sampleRate: 96000, bitsPerSample: 24 });
    expect(Array.from(p24.channels[0])).toEqual([8388607, -8388608, 5]);
  });

  it('24비트에 16비트 음원을 담으면 실제로 쓰인 비트는 16', () => {
    const c = Int32Array.from({ length: 1000 }, (_, i) => Math.round(Math.sin(i / 10) * 20000) * 256);
    expect(pcmToFloat({ sampleRate: 44100, bitsPerSample: 24, channels: [c] })).toMatchObject({ bits: 24, usedBits: 16 });
    const real = Int32Array.from({ length: 1000 }, (_, i) => Math.round(Math.sin(i / 10) * 5000000) + 1);
    expect(pcmToFloat({ sampleRate: 44100, bitsPerSample: 24, channels: [real] }).usedBits).toBe(24);
  });

  it('WAV → 무손실 경로로 디코딩하고 분석', () => {
    const fs = 44100;
    const n = fs * 4;
    const c = Int32Array.from({ length: n }, (_, i) => Math.round(Math.sin((2 * Math.PI * 1000 * i) / fs) * 0.0708 * 32767)); // −23 dBFS
    const wav = encodeWav({ sampleRate: fs, bitsPerSample: 16, channels: [c, c] });
    const d = decodeLossless('a.wav', wav)!;
    const r = analyzeDecoded(d, { name: 'a.wav', size: wav.length, lossless: true });
    expect(r.loudness.integrated).toBeCloseTo(-23, 0);
    expect(r).toMatchObject({ container: 'wav', lossless: true, sampleRate: fs, channelCount: 2, bits: 16, usedBits: 16 });
    expect(r.durationSec).toBeCloseTo(4, 2);
    expect(decodeLossless('a.mp3', new Uint8Array([0xff, 0xfb, 0x90, 0x00]))).toBeUndefined();
  });

  it('MP3·M4A·Opus 헤더에서 샘플레이트, 우연한 패턴은 무시', () => {
    // MPEG1 Layer III 128kbps 48kHz 프레임 두 개(프레임 길이 144000×128/48000 = 384바이트)
    const two = (rateBits: number, len: number, pre: number[] = []) => {
      const b = new Uint8Array(pre.length + len * 2);
      b.set(pre);
      for (const o of [pre.length, pre.length + len]) b.set([0xff, 0xfb, 0x90 | rateBits, 0x00], o);
      return b;
    };
    expect(sniffSampleRate(two(0x04, 384, [0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 0]))).toBe(48000);
    expect(sniffSampleRate(two(0x00, 417))).toBe(44100); // 144000×128/44100 = 417
    // 다음 프레임이 엉뚱한 곳에 있으면 MP3로 보지 않는다
    const bad = new Uint8Array(2000);
    bad.set([0xff, 0xfb, 0x98, 0x00], 100); // 32kHz처럼 보이는 우연한 바이트
    expect(sniffSampleRate(bad)).toBeUndefined();
    expect(sniffSampleRate(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0]))).toBe(48000); // WebM
    expect(sniffSampleRate(new Uint8Array([0x4f, 0x67, 0x67, 0x53, 0, 0, 0, 0]))).toBe(48000); // OggS
    const mp4 = new Uint8Array(64);
    mp4.set([0x6d, 0x70, 0x34, 0x61], 4);
    mp4[4 + 28] = 0xac;
    mp4[4 + 29] = 0x44; // 44100
    expect(sniffSampleRate(mp4)).toBe(44100);
    expect(sniffSampleRate(new Uint8Array(32))).toBeUndefined();
  });
});

describe('플랫폼 음량 페널티', () => {
  it('크면 줄이고, 조용하면 올리는 곳만 올리되 피크 여유 안에서', () => {
    const p = Object.fromEntries(penalties(-8, -0.2).map((x) => [x.platform.name, x]));
    expect(p.Spotify.gainDb).toBe(-6);
    expect(p['Apple Music'].gainDb).toBe(-8);
    const q = Object.fromEntries(penalties(-20, -3).map((x) => [x.platform.name, x]));
    expect(q.Spotify).toMatchObject({ gainDb: 2, limitedDb: 4 }); // +6 필요하지만 −1dBTP까지 2dB만
    expect(q.YouTube.gainDb).toBe(0);
    expect(q['Apple Music'].gainDb).toBe(4);
    expect(penalties(-Infinity, -Infinity)).toEqual([]);
  });
});

// 자유 라이선스 테스트 음원(scripts/fetch-test-audio.mjs로 받음). 없으면 건너뛴다.
const dir = join(process.cwd(), 'test-audio');
const has = (f: string) => existsSync(join(dir, f));
describe.skipIf(!has('TR-909 House Beat.wav') || !has('Inter Album - Track 1.flac'))('실제 음원(test-audio)', () => {
  it('TR-909(float WAV)와 FLAC을 끝까지 분석', () => {
    for (const f of ['TR-909 House Beat.wav', 'Inter Album - Track 1.flac']) {
      const bytes = new Uint8Array(readFileSync(join(dir, f)));
      const d = decodeLossless(f, bytes)!;
      const r = analyzeDecoded(d, { name: f, size: statSync(join(dir, f)).size, lossless: true });
      expect(Number.isFinite(r.loudness.integrated), f).toBe(true);
      expect(r.loudness.integrated).toBeLessThan(0);
      expect(r.loudness.truePeakDb).toBeGreaterThanOrEqual(r.loudness.samplePeakDb - 0.001);
      expect(['ok', 'suspect', 'fake', 'unknown']).toContain(r.quality.verdict);
      console.info(f, r.loudness.integrated.toFixed(1), 'LUFS', r.loudness.truePeakDb.toFixed(1), 'dBTP', r.spectrum.cutoffHz, r.spectrum.sharp, r.quality.verdict);
    }
  }, 60000);
});
