/**
 * FLAC 메타데이터 블록 읽기·쓰기.
 *   "fLaC" + [헤더(마지막 1비트, 종류 7비트, 길이 24비트) + 본문]… + 오디오 프레임
 *   0 STREAMINFO, 1 PADDING, 2 APPLICATION, 3 SEEKTABLE, 4 VORBIS_COMMENT, 5 CUESHEET, 6 PICTURE
 */
import { TAG_FIELDS, AudioFileError, type AudioTags, type Picture } from './types';

export const BLOCK = { STREAMINFO: 0, PADDING: 1, SEEKTABLE: 3, VORBIS_COMMENT: 4, PICTURE: 6 } as const;

export interface StreamInfo {
  minBlockSize: number;
  maxBlockSize: number;
  minFrameSize: number;
  maxFrameSize: number;
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
  totalSamples: number;
  md5: Uint8Array;
}

export interface RawBlock {
  type: number;
  data: Uint8Array;
}

export interface FlacMetadata {
  streamInfo: StreamInfo;
  blocks: RawBlock[];
  vendor?: string;
  /** Vorbis comment 원본 필드 ("ARTIST" → ["a", "b"]) */
  comments: Record<string, string[]>;
  tags: AudioTags;
  picture?: Picture;
  /** 첫 오디오 프레임이 시작하는 바이트 위치 */
  audioOffset: number;
}

const enc = new TextEncoder();
const dec = new TextDecoder('utf-8');

export function packStreamInfo(s: StreamInfo): Uint8Array {
  const b = new Uint8Array(34);
  const dv = new DataView(b.buffer);
  dv.setUint16(0, s.minBlockSize);
  dv.setUint16(2, s.maxBlockSize);
  b[4] = (s.minFrameSize >>> 16) & 0xff;
  b[5] = (s.minFrameSize >>> 8) & 0xff;
  b[6] = s.minFrameSize & 0xff;
  b[7] = (s.maxFrameSize >>> 16) & 0xff;
  b[8] = (s.maxFrameSize >>> 8) & 0xff;
  b[9] = s.maxFrameSize & 0xff;
  // 샘플레이트 20비트 | 채널-1 3비트 | bps-1 5비트 | 총 샘플 36비트
  b[10] = (s.sampleRate >>> 12) & 0xff;
  b[11] = (s.sampleRate >>> 4) & 0xff;
  b[12] = ((s.sampleRate & 0xf) << 4) | (((s.channels - 1) & 7) << 1) | (((s.bitsPerSample - 1) >> 4) & 1);
  const hi = Math.floor(s.totalSamples / 2 ** 32) & 0xf;
  b[13] = (((s.bitsPerSample - 1) & 0xf) << 4) | hi;
  dv.setUint32(14, s.totalSamples >>> 0);
  b.set(s.md5, 18);
  return b;
}

export function unpackStreamInfo(b: Uint8Array): StreamInfo {
  if (b.length < 34) throw new AudioFileError('STREAMINFO가 너무 짧습니다.');
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  return {
    minBlockSize: dv.getUint16(0),
    maxBlockSize: dv.getUint16(2),
    minFrameSize: (b[4] << 16) | (b[5] << 8) | b[6],
    maxFrameSize: (b[7] << 16) | (b[8] << 8) | b[9],
    sampleRate: (b[10] << 12) | (b[11] << 4) | (b[12] >> 4),
    channels: ((b[12] >> 1) & 7) + 1,
    bitsPerSample: (((b[12] & 1) << 4) | (b[13] >> 4)) + 1,
    totalSamples: (b[13] & 0xf) * 2 ** 32 + dv.getUint32(14),
    md5: b.slice(18, 34),
  };
}

export function packVorbisComment(vendor: string, fields: [string, string][]): Uint8Array {
  const v = enc.encode(vendor);
  const items = fields.map(([k, val]) => enc.encode(`${k}=${val}`));
  const out = new Uint8Array(4 + v.length + 4 + items.reduce((a, x) => a + 4 + x.length, 0));
  const dv = new DataView(out.buffer);
  let o = 0;
  dv.setUint32(o, v.length, true);
  out.set(v, (o += 4));
  o += v.length;
  dv.setUint32(o, items.length, true);
  o += 4;
  for (const it of items) {
    dv.setUint32(o, it.length, true);
    out.set(it, o + 4);
    o += 4 + it.length;
  }
  return out;
}

export function unpackVorbisComment(b: Uint8Array): { vendor: string; fields: [string, string][] } {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let o = 0;
  const vlen = dv.getUint32(o, true);
  const vendor = dec.decode(b.subarray(4, 4 + vlen));
  o = 4 + vlen;
  const n = dv.getUint32(o, true);
  o += 4;
  const fields: [string, string][] = [];
  for (let i = 0; i < n && o + 4 <= b.length; i++) {
    const len = dv.getUint32(o, true);
    const s = dec.decode(b.subarray(o + 4, o + 4 + len));
    o += 4 + len;
    const eq = s.indexOf('=');
    if (eq > 0) fields.push([s.slice(0, eq).toUpperCase(), s.slice(eq + 1)]);
  }
  return { vendor, fields };
}

/** 화면 태그 → Vorbis 필드 목록. 아티스트는 " / "나 ";"로 나뉘어 있으면 필드를 여러 번 쓴다. */
export function tagsToFields(tags: AudioTags): [string, string][] {
  const out: [string, string][] = [];
  for (const f of TAG_FIELDS) {
    const v = tags[f.key]?.trim();
    if (!v) continue;
    if (f.key === 'artist' || f.key === 'albumArtist') {
      for (const part of v.split(/\s*;\s*/)) if (part) out.push([f.vorbis, part]);
    } else {
      out.push([f.vorbis, v]);
    }
  }
  return out;
}

export function fieldsToTags(fields: [string, string][]): AudioTags {
  const tags: AudioTags = {};
  const alias: Record<string, keyof AudioTags> = { YEAR: 'year', KEY: 'key', ORGANIZATION: 'label', PUBLISHER: 'label', DESCRIPTION: 'comment', TEMPO: 'bpm' };
  for (const [k, v] of fields) {
    const key = TAG_FIELDS.find((f) => f.vorbis === k)?.key ?? alias[k];
    if (!key) continue;
    if ((key === 'artist' || key === 'albumArtist') && tags[key]) tags[key] = `${tags[key]}; ${v}`;
    else if (!tags[key]) tags[key] = key === 'year' ? v.slice(0, 4) : v;
  }
  return tags;
}

/** JPEG/PNG의 가로세로를 읽는다(PICTURE 블록에 들어간다). 모르면 0. */
export function imageSize(b: Uint8Array): { width: number; height: number; depth: number } {
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) {
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    const depth = b[24] * ({ 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[b[25]] ?? 1);
    return { width: dv.getUint32(16), height: dv.getUint32(20), depth };
  }
  if (b[0] === 0xff && b[1] === 0xd8) {
    let o = 2;
    while (o + 9 < b.length) {
      if (b[o] !== 0xff) {
        o++;
        continue;
      }
      const m = b[o + 1];
      const len = (b[o + 2] << 8) | b[o + 3];
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
        return { height: (b[o + 5] << 8) | b[o + 6], width: (b[o + 7] << 8) | b[o + 8], depth: b[o + 4] * b[o + 9] };
      }
      o += 2 + len;
    }
  }
  return { width: 0, height: 0, depth: 0 };
}

export function packPicture(p: Picture): Uint8Array {
  const mime = enc.encode(p.mime);
  const desc = enc.encode(p.description ?? '');
  const size = imageSize(p.data);
  const out = new Uint8Array(32 + mime.length + desc.length + p.data.length);
  const dv = new DataView(out.buffer);
  let o = 0;
  dv.setUint32(o, 3); // 앞표지
  dv.setUint32((o += 4), mime.length);
  out.set(mime, (o += 4));
  dv.setUint32((o += mime.length), desc.length);
  out.set(desc, (o += 4));
  o += desc.length;
  dv.setUint32(o, p.width ?? size.width);
  dv.setUint32((o += 4), p.height ?? size.height);
  dv.setUint32((o += 4), size.depth);
  dv.setUint32((o += 4), 0);
  dv.setUint32((o += 4), p.data.length);
  out.set(p.data, o + 4);
  return out;
}

export function unpackPicture(b: Uint8Array): Picture & { type: number } {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let o = 0;
  const type = dv.getUint32(o);
  const mlen = dv.getUint32((o += 4));
  const mime = dec.decode(b.subarray(o + 4, o + 4 + mlen));
  o += 4 + mlen;
  const dlen = dv.getUint32(o);
  const description = dec.decode(b.subarray(o + 4, o + 4 + dlen));
  o += 4 + dlen;
  const width = dv.getUint32(o);
  const height = dv.getUint32(o + 4);
  o += 16;
  const len = dv.getUint32(o);
  return { type, mime, description, width, height, data: b.slice(o + 4, o + 4 + len) };
}

/** 메타데이터 블록들을 "fLaC" 바로 뒤에 올 바이트로 만든다(마지막 블록 표시 포함). */
export function packBlocks(blocks: RawBlock[]): Uint8Array {
  const total = blocks.reduce((a, b) => a + 4 + b.data.length, 0);
  const out = new Uint8Array(4 + total);
  out.set([0x66, 0x4c, 0x61, 0x43]); // fLaC
  let o = 4;
  blocks.forEach((b, i) => {
    if (b.data.length >= 1 << 24) throw new AudioFileError('메타데이터 블록이 너무 큽니다(커버 이미지가 16MB를 넘음).');
    out[o] = (i === blocks.length - 1 ? 0x80 : 0) | (b.type & 0x7f);
    out[o + 1] = (b.data.length >>> 16) & 0xff;
    out[o + 2] = (b.data.length >>> 8) & 0xff;
    out[o + 3] = b.data.length & 0xff;
    out.set(b.data, o + 4);
    o += 4 + b.data.length;
  });
  return out;
}

export function isFlac(b: Uint8Array): boolean {
  return b.length >= 4 && b[0] === 0x66 && b[1] === 0x4c && b[2] === 0x61 && b[3] === 0x43;
}

/** FLAC 파일의 메타데이터를 읽는다. 앞에 ID3 태그가 붙은 파일도 처리한다. */
export function readFlacMetadata(bytes: Uint8Array): FlacMetadata {
  let start = 0;
  if (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) {
    start = 10 + (((bytes[6] & 0x7f) << 21) | ((bytes[7] & 0x7f) << 14) | ((bytes[8] & 0x7f) << 7) | (bytes[9] & 0x7f));
  }
  if (!isFlac(bytes.subarray(start))) throw new AudioFileError('FLAC 파일이 아닙니다.');
  let o = start + 4;
  const blocks: RawBlock[] = [];
  for (;;) {
    if (o + 4 > bytes.length) throw new AudioFileError('FLAC 메타데이터가 중간에 끝났습니다.');
    const last = bytes[o] & 0x80;
    const type = bytes[o] & 0x7f;
    const len = (bytes[o + 1] << 16) | (bytes[o + 2] << 8) | bytes[o + 3];
    blocks.push({ type, data: bytes.slice(o + 4, o + 4 + len) });
    o += 4 + len;
    if (last) break;
  }
  const si = blocks.find((b) => b.type === BLOCK.STREAMINFO);
  if (!si) throw new AudioFileError('FLAC에 STREAMINFO가 없습니다.');

  const comments: Record<string, string[]> = {};
  let vendor: string | undefined;
  let fields: [string, string][] = [];
  const vc = blocks.find((b) => b.type === BLOCK.VORBIS_COMMENT);
  if (vc) {
    const r = unpackVorbisComment(vc.data);
    vendor = r.vendor;
    fields = r.fields;
    for (const [k, v] of fields) (comments[k] ??= []).push(v);
  }
  const pics = blocks.filter((b) => b.type === BLOCK.PICTURE).map((b) => unpackPicture(b.data));
  const pic = pics.find((p) => p.type === 3) ?? pics[0];
  return {
    streamInfo: unpackStreamInfo(si.data),
    blocks,
    vendor,
    comments,
    tags: fieldsToTags(fields),
    picture: pic ? { mime: pic.mime, data: pic.data, description: pic.description, width: pic.width, height: pic.height } : undefined,
    audioOffset: o,
  };
}

export const DEFAULT_PADDING = 8192;

/** 태그 블록(VORBIS_COMMENT, PICTURE, PADDING)을 새로 만든다. */
export function tagBlocks(vendor: string, tags: AudioTags, picture: Picture | undefined, padding = DEFAULT_PADDING): RawBlock[] {
  const out: RawBlock[] = [{ type: BLOCK.VORBIS_COMMENT, data: packVorbisComment(vendor, tagsToFields(tags)) }];
  if (picture) out.push({ type: BLOCK.PICTURE, data: packPicture(picture) });
  if (padding > 0) out.push({ type: BLOCK.PADDING, data: new Uint8Array(padding) });
  return out;
}

/**
 * 이미 있는 FLAC의 태그만 바꾼다. 오디오 프레임은 바이트 그대로 둔다.
 * STREAMINFO, SEEKTABLE, CUESHEET 등 다른 블록은 유지하고, 태그·커버·패딩만 바꾼다.
 */
export function retagFlac(bytes: Uint8Array, tags: AudioTags, picture?: Picture | null): Uint8Array {
  const meta = readFlacMetadata(bytes);
  // picture: 새 앞표지 / undefined = 원래 앞표지 유지 / null = 앞표지 삭제. 다른 종류 그림은 그대로 둔다.
  let existingFront: Picture | undefined;
  const keep = meta.blocks.filter((b) => {
    if (b.type === BLOCK.VORBIS_COMMENT || b.type === BLOCK.PADDING) return false;
    if (b.type === BLOCK.PICTURE) {
      const p = unpackPicture(b.data);
      if (p.type === 3) {
        existingFront ??= p;
        return false;
      }
    }
    return true;
  });
  const front = picture === null ? undefined : (picture ?? existingFront);
  const head = packBlocks([...keep, ...tagBlocks(meta.vendor ?? 'support-to-dj', tags, front)]);
  const audio = bytes.subarray(meta.audioOffset);
  const out = new Uint8Array(head.length + audio.length);
  out.set(head);
  out.set(audio, head.length);
  return out;
}
