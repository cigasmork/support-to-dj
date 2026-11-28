import { describe, expect, it } from 'vitest';
import { BitReader, BitWriter } from '../bits';
import { crc16, crc32, crc8, Md5, toHex } from '../checksum';
import { convertToFlac, mergeTags, tagsFromFileName } from '../convert';
import { decodeFlac } from '../decoder';
import { encodeFlac, type Level } from '../encoder';
import { readFlacMetadata, retagFlac } from '../metadata';
import { decodeWav, encodeWav } from '../wav';
import type { Pcm } from '../types';
import { makeZip } from '../../zip';

const ascii = (s: string) => new TextEncoder().encode(s);

describe('체크섬 (표준 검증 벡터)', () => {
  it('CRC-8 / CRC-16 / CRC-32 of "123456789"', () => {
    const b = ascii('123456789');
    expect(crc8(b)).toBe(0xf4);
    expect(crc16(b)).toBe(0xfee8);
    expect(crc32(b)).toBe(0xcbf43926);
  });

  it('MD5', () => {
    expect(toHex(new Md5().digest())).toBe('d41d8cd98f00b204e9800998ecf8427e');
    expect(toHex(new Md5().update(ascii('abc')).digest())).toBe('900150983cd24fb0d6963f7d28e17f72');
    expect(toHex(new Md5().update(ascii('The quick brown fox jumps over the lazy dog')).digest())).toBe('9e107d9d372bb6826bd81d3542a419d6');
    // 조각내서 넣어도 같아야 한다
    const big = new Uint8Array(100_003).map((_, i) => (i * 31 + 7) & 0xff);
    const whole = toHex(new Md5().update(big).digest());
    const m = new Md5();
    for (let i = 0; i < big.length; i += 777) m.update(big.subarray(i, i + 777));
    expect(toHex(m.digest())).toBe(whole);
  });
});

describe('비트 입출력', () => {
  it('부호 있는 값, 큰 값, Rice 왕복', () => {
    const w = new BitWriter(16);
    const vals: [number, number][] = [];
    let seed = 1;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 5000; i++) {
      const bits = 1 + Math.floor(rnd() * 32);
      const v = Math.floor(rnd() * 2 ** bits);
      vals.push([v, bits]);
      w.write(v, bits);
    }
    const rices: [number, number][] = [];
    for (let i = 0; i < 5000; i++) {
      const k = Math.floor(rnd() * 20);
      const r = Math.floor((rnd() - 0.5) * 2 ** (k + 3));
      rices.push([r, k]);
      w.writeRice(r, k);
    }
    w.writeSigned(-5, 4);
    w.writeSigned(-(2 ** 24), 25);
    w.align();
    const r = new BitReader(w.bytes());
    for (const [v, bits] of vals) expect(r.read(bits)).toBe(v);
    for (const [v, k] of rices) expect(r.readRice(k)).toBe(v);
    expect(r.readSigned(4)).toBe(-5);
    expect(r.readSigned(25)).toBe(-(2 ** 24));
  });
});

// ---------- 합성 신호 ----------
function makePcm(n: number, nch: number, bps: number, fn: (i: number, c: number) => number, sampleRate = 44100): Pcm {
  const max = 2 ** (bps - 1) - 1;
  const min = -(2 ** (bps - 1));
  return {
    sampleRate,
    bitsPerSample: bps,
    channels: Array.from({ length: nch }, (_, c) => {
      const a = new Int32Array(n);
      for (let i = 0; i < n; i++) a[i] = Math.max(min, Math.min(max, Math.round(fn(i, c))));
      return a;
    }),
  };
}

let noiseSeed = 12345;
const noise = () => ((noiseSeed = (noiseSeed * 1103515245 + 12345) % 2147483648) / 2147483648) * 2 - 1;

const CASES: [string, Pcm][] = [
  ['무음 16bit 스테레오', makePcm(10000, 2, 16, () => 0)],
  ['사인파 16bit 스테레오', makePcm(20000, 2, 16, (i, c) => 20000 * Math.sin((2 * Math.PI * (440 + c * 3) * i) / 44100))],
  ['잡음 24bit 스테레오', makePcm(9000, 2, 24, () => noise() * 8_000_000)],
  ['모노 8bit', makePcm(7000, 1, 8, (i) => 100 * Math.sin(i / 7) + noise() * 10)],
  ['클리핑 사각파 16bit', makePcm(12000, 2, 16, (i) => (Math.floor(i / 50) % 2 ? 40000 : -40000))],
  ['좌우 같은 채널(사이드=0)', makePcm(8192, 2, 16, (i) => 9000 * Math.sin(i / 13))],
  ['왼쪽만 소리', makePcm(8192, 2, 24, (i, c) => (c === 0 ? 3_000_000 * Math.sin(i / 9) : 0))],
  ['24bit 그릇에 16bit 내용(wasted bits)', makePcm(10000, 2, 24, (i) => Math.round(15000 * Math.sin(i / 21)) * 256)],
  ['아주 짧음(5샘플)', makePcm(5, 2, 16, (i) => i * 1000 - 2000)],
  ['특이한 샘플레이트 37800 + 6채널', makePcm(5000, 6, 16, (i, c) => 5000 * Math.sin((i * (c + 1)) / 17), 37800)],
  ['풀스케일 24bit 극단값', makePcm(6000, 2, 24, (i) => (i % 3 === 0 ? 8388607 : i % 3 === 1 ? -8388608 : 0))],
];

describe('FLAC 인코딩 → 디코딩 왕복 (샘플이 완전히 같아야 함)', () => {
  for (const level of ['fast', 'normal', 'max'] as Level[]) {
    for (const [name, pcm] of CASES) {
      it(`${level}: ${name}`, () => {
        const { bytes, streamInfo } = encodeFlac(pcm, { title: name }, undefined, { level });
        const dec = decodeFlac(bytes);
        expect(dec.md5Ok).toBe(true);
        expect(dec.pcm.sampleRate).toBe(pcm.sampleRate);
        expect(dec.pcm.bitsPerSample).toBe(pcm.bitsPerSample);
        expect(streamInfo.totalSamples).toBe(pcm.channels[0].length);
        expect(dec.pcm.channels.length).toBe(pcm.channels.length);
        dec.pcm.channels.forEach((c, i) => expect(c).toEqual(pcm.channels[i]));
      });
    }
  }

  it('압축이 실제로 된다(사인파는 원본의 30% 미만)', () => {
    const pcm = CASES[1][1];
    const raw = pcm.channels[0].length * 2 * 2;
    const { bytes } = encodeFlac(pcm, {}, undefined, { level: 'normal', padding: 0 });
    expect(bytes.length / raw).toBeLessThan(0.3);
  });
});

describe('WAV 읽기', () => {
  it('8/16/24bit PCM 왕복', () => {
    for (const bps of [8, 16, 24]) {
      const pcm = makePcm(3000, 2, bps, (i, c) => (2 ** (bps - 2)) * Math.sin((i + c * 100) / 11));
      const back = decodeWav(encodeWav(pcm));
      expect(back.pcm.bitsPerSample).toBe(bps);
      back.pcm.channels.forEach((c, i) => expect(c).toEqual(pcm.channels[i]));
    }
  });

  function floatWav(samples: number[][], extensible = false, listInfo?: Record<string, string>, id3?: Uint8Array): Uint8Array {
    const nch = samples.length;
    const n = samples[0].length;
    const data = new Float32Array(n * nch);
    for (let i = 0; i < n; i++) for (let c = 0; c < nch; c++) data[i * nch + c] = samples[c][i];
    const chunks: Uint8Array[] = [];
    const chunk = (id: string, body: Uint8Array) => {
      const h = new Uint8Array(8 + body.length + (body.length & 1));
      h.set(ascii(id));
      new DataView(h.buffer).setUint32(4, body.length, true);
      h.set(body, 8);
      chunks.push(h);
    };
    const fmt = new Uint8Array(extensible ? 40 : 16);
    const dv = new DataView(fmt.buffer);
    dv.setUint16(0, extensible ? 0xfffe : 3, true);
    dv.setUint16(2, nch, true);
    dv.setUint32(4, 48000, true);
    dv.setUint32(8, 48000 * nch * 4, true);
    dv.setUint16(12, nch * 4, true);
    dv.setUint16(14, 32, true);
    if (extensible) {
      dv.setUint16(16, 22, true);
      dv.setUint16(24, 3, true);
    }
    chunk('fmt ', fmt);
    if (listInfo) {
      const parts: number[] = [...ascii('INFO')];
      for (const [k, v] of Object.entries(listInfo)) {
        const t = [...ascii(v), 0];
        if (t.length & 1) t.push(0);
        parts.push(...ascii(k), t.length & 0xff, 0, 0, 0, ...t);
      }
      chunk('LIST', new Uint8Array(parts));
    }
    if (id3) chunk('id3 ', id3);
    chunk('data', new Uint8Array(data.buffer));
    const body = chunks.reduce((a, c) => a + c.length, 4);
    const out = new Uint8Array(8 + body);
    out.set(ascii('RIFF'));
    new DataView(out.buffer).setUint32(4, body, true);
    out.set(ascii('WAVE'), 8);
    let o = 12;
    for (const c of chunks) {
      out.set(c, o);
      o += c.length;
    }
    return out;
  }

  it('float WAV: 16bit로 정확히 표현되면 무손실', () => {
    const s = Array.from({ length: 1000 }, (_, i) => Math.round(10000 * Math.sin(i / 5)) / 32768);
    const r = decodeWav(floatWav([s, s], true));
    expect(r.float).toEqual({ exact: true, maxError: 0, clipped: 0 });
    expect(r.pcm.bitsPerSample).toBe(16);
    expect(r.pcm.channels[0][1]).toBe(Math.round(10000 * Math.sin(1 / 5)));
  });

  it('float WAV: 정확히 안 되면 24bit 반올림 + 경고', () => {
    const s = Array.from({ length: 1000 }, (_, i) => 0.3 * Math.sin(i / 3) + 1e-9);
    const wav = floatWav([s, s]);
    const r = decodeWav(wav);
    expect(r.float?.exact).toBe(false);
    expect(r.pcm.bitsPerSample).toBe(24);
    expect(r.float!.maxError).toBeLessThan(2 ** -23);
    const res = convertToFlac(wav, {}, undefined);
    expect(res.verified).toBe(true);
    expect(res.lossless).toBe(false);
    expect(res.warnings.join()).toMatch(/완전한 무손실은 아닙니다/);
  });

  it('LIST/INFO와 id3 청크에서 태그를 읽는다', () => {
    // ID3v2.3: TIT2, TPE1, TBPM, TKEY
    const frame = (id: string, text: string) => {
      const t = [3, ...ascii(text)];
      return [...ascii(id), 0, 0, 0, t.length, 0, 0, ...t];
    };
    const frames = [...frame('TIT2', 'Id3 Title'), ...frame('TPE1', 'Id3 Artist'), ...frame('TBPM', '124'), ...frame('TKEY', '8A')];
    const id3 = new Uint8Array([...ascii('ID3'), 3, 0, 0, 0, 0, 0, frames.length, ...frames]);
    const s = [0, 0.5, -0.5, 0.25];
    const wav = floatWav([s], false, { INAM: 'Info Title', IGNR: 'Techno', ICRD: '2021-05-01' }, id3);
    const r = decodeWav(wav);
    expect(r.header.tags).toMatchObject({ title: 'Id3 Title', artist: 'Id3 Artist', bpm: '124', key: '8A', genre: 'Techno', year: '2021' });
  });

  it('지원하지 않는 WAV는 이유를 알려준다', () => {
    const pcm = makePcm(100, 2, 16, () => 0);
    const wav = encodeWav(pcm);
    new DataView(wav.buffer).setUint16(20, 2, true); // ADPCM
    expect(() => decodeWav(wav)).toThrowError(/압축된 WAV/);
    expect(() => decodeWav(ascii('RIFF0000AVI LIST'))).toThrowError(/WAV 파일이 아닙니다/);
  });
});

describe('태그', () => {
  const pcm = makePcm(5000, 2, 16, (i) => 1000 * Math.sin(i / 10));
  // 1x1 PNG
  const png = new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 0x1f, 0x15, 0xc4,
    0x89, 0, 0, 0, 0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0, 1, 0, 0, 5, 0, 1, 0x0d, 0x0a, 0x2d, 0xb4, 0, 0, 0, 0, 0x49, 0x45, 0x4e,
    0x44, 0xae, 0x42, 0x60, 0x82,
  ]);

  it('Vorbis comment와 커버를 쓰고 다시 읽는다', () => {
    const tags = { title: '새벽 (Extended Mix)', artist: 'A; B', bpm: '124', key: '8A', label: 'Night Shift', year: '2025' };
    const { bytes } = encodeFlac(pcm, tags, { mime: 'image/png', data: png });
    const m = readFlacMetadata(bytes);
    expect(m.tags).toMatchObject(tags);
    expect(m.comments.ARTIST).toEqual(['A', 'B']);
    expect(m.comments.INITIALKEY).toEqual(['8A']);
    expect(m.picture).toMatchObject({ mime: 'image/png', width: 1, height: 1 });
    expect(m.picture!.data).toEqual(png);
  });

  it('태그만 다시 쓰면 오디오는 바이트 그대로', () => {
    const { bytes } = encodeFlac(pcm, { title: 'Old' }, { mime: 'image/png', data: png });
    const res = convertToFlac(bytes, { title: 'New', genre: 'House' }, undefined);
    expect(res.retagOnly).toBe(true);
    expect(res.verified).toBe(true);
    const m = readFlacMetadata(res.flac);
    expect(m.tags).toEqual({ title: 'New', genre: 'House' });
    expect(m.picture?.data).toEqual(png); // 커버를 안 주면 원래 커버 유지
    expect(decodeFlac(res.flac).md5Ok).toBe(true);
    expect(readFlacMetadata(retagFlac(bytes, {}, null)).picture).toBeUndefined();
  });

  it('파일 이름에서 태그 추정', () => {
    expect(tagsFromFileName('01 - Odd Lantern - Salt Motion (Extended Mix).wav')).toEqual({
      trackNumber: '1',
      artist: 'Odd Lantern',
      title: 'Salt Motion (Extended Mix)',
    });
    expect(tagsFromFileName('Techno_music_001.wav')).toEqual({ title: 'Techno music 001' });
    expect(tagsFromFileName('2019 - Album Intro.wav')).toEqual({ artist: '2019', title: 'Album Intro' });
    expect(mergeTags({ title: 'A', artist: '' }, { artist: 'B', title: 'X' })).toEqual({ title: 'A', artist: 'B' });
  });
});

describe('ZIP', () => {
  it('store ZIP 구조', () => {
    const z = makeZip([
      { name: '한글 이름.flac', data: ascii('hello') },
      { name: 'b.flac', data: new Uint8Array(1000) },
    ]);
    const dv = new DataView(z.buffer);
    expect(dv.getUint32(0, true)).toBe(0x04034b50);
    const eocd = z.length - 22;
    expect(dv.getUint32(eocd, true)).toBe(0x06054b50);
    expect(dv.getUint16(eocd + 10, true)).toBe(2);
    expect(dv.getUint32(14, true)).toBe(crc32(ascii('hello')));
  });
});
