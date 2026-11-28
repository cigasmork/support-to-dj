/**
 * WAV → FLAC 변환과 검증, 기존 FLAC 태그 다시 쓰기를 묶는다. 워커와 테스트가 함께 쓴다.
 */
import { decodeFlac } from './decoder';
import { encodeFlac, type Level } from './encoder';
import { isFlac, readFlacMetadata, retagFlac } from './metadata';
import { decodeWav, readWavHeader, type FloatConversion } from './wav';
import { AudioFileError, type AudioTags, type Picture } from './types';

export interface InspectResult {
  kind: 'wav' | 'flac';
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
  format: 'pcm' | 'float' | 'flac';
  durationSec: number;
  tags: AudioTags;
  picture?: Picture;
  notes: string[];
}

/** 파일을 열어 형식과 기존 태그를 읽는다(변환 전 미리보기). */
export function inspectAudio(bytes: Uint8Array): InspectResult {
  if (isFlac(bytes) || (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33)) {
    const m = readFlacMetadata(bytes);
    const si = m.streamInfo;
    return {
      kind: 'flac',
      sampleRate: si.sampleRate,
      channels: si.channels,
      bitsPerSample: si.bitsPerSample,
      format: 'flac',
      durationSec: si.totalSamples / si.sampleRate,
      tags: m.tags,
      picture: m.picture,
      notes: ['이미 FLAC이라 오디오는 그대로 두고 태그만 다시 씁니다.'],
    };
  }
  const h = readWavHeader(bytes);
  const notes: string[] = [];
  if (h.format === 'float') notes.push(`${h.sourceBits}비트 float WAV입니다. FLAC은 정수만 저장해서, 정확히 바뀌는지 변환할 때 확인합니다.`);
  return {
    kind: 'wav',
    sampleRate: h.sampleRate,
    channels: h.channels,
    bitsPerSample: h.sourceBits,
    format: h.format,
    durationSec: h.durationSec,
    tags: h.tags,
    picture: h.picture,
    notes,
  };
}

export interface ConvertResult {
  flac: Uint8Array;
  inputBytes: number;
  outputBytes: number;
  bitsPerSample: number;
  /** 다시 풀어서 원본 샘플과 완전히 같고 MD5도 맞음 */
  verified: boolean;
  /** 원본 대비 무손실인가(float에서 반올림이 있었으면 false) */
  lossless: boolean;
  float?: FloatConversion;
  md5: string;
  encodeMs: number;
  verifyMs: number;
  warnings: string[];
  retagOnly: boolean;
}

export interface ConvertOptions {
  level?: Level;
  onProgress?: (fraction: number, stage: 'encode' | 'verify') => void;
}

function samePcm(a: Int32Array[], b: Int32Array[]): boolean {
  if (a.length !== b.length) return false;
  for (let c = 0; c < a.length; c++) {
    const x = a[c];
    const y = b[c];
    if (x.length !== y.length) return false;
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false;
  }
  return true;
}

/** WAV면 FLAC으로 바꾸고, FLAC이면 태그만 바꾼다. 결과는 항상 다시 풀어서 확인한다. */
export function convertToFlac(bytes: Uint8Array, tags: AudioTags, picture: Picture | undefined, opts: ConvertOptions = {}): ConvertResult {
  const t0 = performance.now();
  if (isFlac(bytes) || (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33)) {
    const out = retagFlac(bytes, tags, picture);
    const before = readFlacMetadata(bytes);
    const after = readFlacMetadata(out);
    // 오디오 프레임 바이트가 그대로인지 확인한다.
    const a = bytes.subarray(before.audioOffset);
    const b = out.subarray(after.audioOffset);
    let same = a.length === b.length;
    for (let i = 0; same && i < a.length; i++) same = a[i] === b[i];
    return {
      flac: out,
      inputBytes: bytes.length,
      outputBytes: out.length,
      bitsPerSample: after.streamInfo.bitsPerSample,
      verified: same,
      lossless: same,
      md5: Array.from(after.streamInfo.md5, (x) => x.toString(16).padStart(2, '0')).join(''),
      encodeMs: Math.round(performance.now() - t0),
      verifyMs: 0,
      warnings: [],
      retagOnly: true,
    };
  }

  const wav = decodeWav(bytes);
  const warnings: string[] = [];
  if (wav.float) {
    if (wav.float.exact) {
      warnings.push(`float 샘플이 ${wav.pcm.bitsPerSample}비트 정수로 정확히 표현돼서 무손실로 바꿨습니다.`);
    } else {
      const db = wav.float.maxError > 0 ? (20 * Math.log10(wav.float.maxError)).toFixed(0) : '-∞';
      warnings.push(`float 샘플을 24비트로 반올림했습니다. 완전한 무손실은 아닙니다(최대 오차 ${db} dBFS, 들리지 않는 수준).`);
    }
    if (wav.float.clipped) warnings.push(`0dBFS를 넘는 샘플 ${wav.float.clipped}개를 잘랐습니다.`);
  }

  const { bytes: flac } = encodeFlac(wav.pcm, tags, picture, {
    level: opts.level,
    onProgress: (d, t) => opts.onProgress?.(t ? d / t : 1, 'encode'),
  });
  const t1 = performance.now();
  opts.onProgress?.(0, 'verify');
  const dec = decodeFlac(flac);
  const verified = dec.md5Ok === true && samePcm(dec.pcm.channels, wav.pcm.channels);
  opts.onProgress?.(1, 'verify');
  if (!verified) throw new AudioFileError('변환 결과를 다시 풀었더니 원본과 달랐습니다. 이 파일은 저장하지 않습니다(버그 신고 부탁).');

  return {
    flac,
    inputBytes: bytes.length,
    outputBytes: flac.length,
    bitsPerSample: wav.pcm.bitsPerSample,
    verified,
    lossless: !wav.float || wav.float.exact,
    float: wav.float,
    md5: dec.md5,
    encodeMs: Math.round(t1 - t0),
    verifyMs: Math.round(performance.now() - t1),
    warnings,
    retagOnly: false,
  };
}

/**
 * 파일 이름에서 아티스트와 제목을 추정한다.
 * "01 - Artist - Title (Extended Mix).wav" → { trackNumber: '1', artist: 'Artist', title: 'Title (Extended Mix)' }
 */
export function tagsFromFileName(name: string): AudioTags {
  let base = name.replace(/\.[A-Za-z0-9]{2,5}$/, '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  const tags: AudioTags = {};
  const num = /^(\d{1,3})\s*[-.)]?\s+(.+)$/.exec(base);
  if (num && !/^\d{4}\b/.test(base)) {
    tags.trackNumber = String(Number(num[1]));
    base = num[2];
  }
  const parts = base.split(/\s+[-–—]\s+/);
  if (parts.length >= 2) {
    tags.artist = parts[0].trim();
    tags.title = parts.slice(1).join(' - ').trim();
  } else {
    tags.title = base;
  }
  return tags;
}

/** 앞의 것이 우선. 빈 칸만 뒤의 값으로 채운다. */
export function mergeTags(...sources: (AudioTags | undefined)[]): AudioTags {
  const out: AudioTags = {};
  for (const s of sources) {
    if (!s) continue;
    for (const [k, v] of Object.entries(s) as [keyof AudioTags, string | undefined][]) {
      if (v && v.trim() && !out[k]?.trim()) out[k] = v.trim();
    }
  }
  return out;
}

export function flacFileName(name: string): string {
  return /\.(wav|wave|flac)$/i.test(name) ? name.replace(/\.(wav|wave|flac)$/i, '.flac') : `${name}.flac`;
}
