/**
 * ID3v2.3 / v2.4 읽기. WAV 파일 안의 "id3 " 청크에 들어 있는 경우가 많다(DJ 앱, 태그 편집기가 씀).
 * 필요한 텍스트 프레임과 앞표지(APIC)만 읽는다.
 */
import type { AudioTags, Picture } from './types';

const FRAME_TO_TAG: Record<string, keyof AudioTags> = {
  TIT2: 'title',
  TPE1: 'artist',
  TALB: 'album',
  TPE2: 'albumArtist',
  TCON: 'genre',
  TYER: 'year',
  TDRC: 'year',
  TRCK: 'trackNumber',
  TPUB: 'label',
  TPE4: 'remixer',
  TCOM: 'composer',
  TBPM: 'bpm',
  TKEY: 'key',
  TSRC: 'isrc',
};

function synchsafe(b: Uint8Array, o: number): number {
  return ((b[o] & 0x7f) << 21) | ((b[o + 1] & 0x7f) << 14) | ((b[o + 2] & 0x7f) << 7) | (b[o + 3] & 0x7f);
}

/** 0xFF 0x00 → 0xFF (unsynchronisation 되돌리기) */
function unsync(b: Uint8Array): Uint8Array {
  const out = new Uint8Array(b.length);
  let j = 0;
  for (let i = 0; i < b.length; i++) {
    out[j++] = b[i];
    if (b[i] === 0xff && b[i + 1] === 0x00) i++;
  }
  return out.subarray(0, j);
}

function decodeText(enc: number, b: Uint8Array): string {
  let s: string;
  if (enc === 1 || enc === 2) {
    let le = enc === 1;
    let start = 0;
    if (b[0] === 0xff && b[1] === 0xfe) {
      le = true;
      start = 2;
    } else if (b[0] === 0xfe && b[1] === 0xff) {
      le = false;
      start = 2;
    }
    s = new TextDecoder(le ? 'utf-16le' : 'utf-16be').decode(b.subarray(start, start + ((b.length - start) & ~1)));
  } else if (enc === 3) {
    s = new TextDecoder('utf-8').decode(b);
  } else {
    s = new TextDecoder('latin1').decode(b);
  }
  return s.replace(/\u0000+$/g, '').replace(/\u0000/g, ' / ');
}

/** 인코딩에 맞는 문자열 끝(NUL) 위치 다음 */
function skipString(enc: number, b: Uint8Array, o: number): number {
  if (enc === 1 || enc === 2) {
    for (let i = o; i + 1 < b.length; i += 2) if (b[i] === 0 && b[i + 1] === 0) return i + 2;
    return b.length;
  }
  for (let i = o; i < b.length; i++) if (b[i] === 0) return i + 1;
  return b.length;
}

export function parseId3(data: Uint8Array): { tags: AudioTags; picture?: Picture } {
  const tags: AudioTags = {};
  let commMain = false;
  let picture: Picture | undefined;
  if (data.length < 10 || data[0] !== 0x49 || data[1] !== 0x44 || data[2] !== 0x33) return { tags };
  const ver = data[3];
  if (ver !== 3 && ver !== 4) return { tags };
  const flags = data[5];
  const size = synchsafe(data, 6);
  let body = data.subarray(10, Math.min(data.length, 10 + size));
  if (ver === 3 && flags & 0x80) body = unsync(body);
  let o = 0;
  if (flags & 0x40) o += ver === 4 ? synchsafe(body, 0) : 4 + ((body[0] << 24) | (body[1] << 16) | (body[2] << 8) | body[3]);

  while (o + 10 <= body.length) {
    const id = String.fromCharCode(body[o], body[o + 1], body[o + 2], body[o + 3]);
    if (!/^[A-Z0-9]{4}$/.test(id)) break; // 패딩
    const len = ver === 4 ? synchsafe(body, o + 4) : (body[o + 4] << 24) | (body[o + 5] << 16) | (body[o + 6] << 8) | body[o + 7];
    const fflags = body[o + 9];
    let fb = body.subarray(o + 10, o + 10 + len);
    o += 10 + len;
    if (ver === 4 && fflags & 0x02) fb = unsync(fb);
    if (fflags & (ver === 4 ? 0x0c : 0xc0)) continue; // 압축·암호화 프레임은 건너뜀
    if (!fb.length) continue;

    const tagKey = FRAME_TO_TAG[id];
    if (tagKey) {
      let v = decodeText(fb[0], fb.subarray(1)).trim();
      if (tagKey === 'genre') v = v.replace(/^\((\d+)\)/, '').trim() || v;
      if (tagKey === 'year') v = v.slice(0, 4);
      if (v && !tags[tagKey]) tags[tagKey] = v;
    } else if (id === 'COMM' && !commMain) {
      // 설명이 빈 코멘트가 본 코멘트. iTunNORM 같은 프로그램용 코멘트는 읽지 않는다
      const enc = fb[0];
      const textStart = skipString(enc, fb, 4); // 1바이트 인코딩 + 3바이트 언어 + 설명
      const desc = decodeText(enc, fb.subarray(4, textStart)).replace(/\0+$/, '').trim();
      const v = decodeText(enc, fb.subarray(textStart)).trim();
      if (v && !desc) { tags.comment = v; commMain = true; }
      else if (v && !tags.comment && !/^itun/i.test(desc)) tags.comment = v;
    } else if (id === 'APIC') {
      const enc = fb[0];
      const mimeEnd = skipString(0, fb, 1);
      const mime = new TextDecoder('latin1').decode(fb.subarray(1, mimeEnd - 1)) || 'image/jpeg';
      const type = fb[mimeEnd];
      const dataStart = skipString(enc, fb, mimeEnd + 1);
      if (!picture || type === 3) {
        picture = { mime: mime.includes('/') ? mime : `image/${mime.toLowerCase()}`, data: fb.slice(dataStart) };
      }
    }
  }
  return { tags, picture };
}
