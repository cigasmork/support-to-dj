/** 파일에 지금 들어 있는 키·에너지 태그를 읽는다(미리보기의 "바꾸기 전" 값). */
import type { AnalysisTags } from '../audio/tag-write';
import { parseId3 } from '../flac/id3';
import { readFlacMetadata } from '../flac/metadata';
import type { AudioTags } from '../flac/types';

const ascii = (b: Uint8Array) => String.fromCharCode(...b);
const synchsafe = (b: Uint8Array, o: number) => ((b[o] & 127) << 21) | ((b[o + 1] & 127) << 14) | ((b[o + 2] & 127) << 7) | (b[o + 3] & 127);

function text(enc: number, b: Uint8Array): string {
  if (enc === 1 || enc === 2) {
    let le = enc === 1, s = 0;
    if (b[0] === 0xff && b[1] === 0xfe) { le = true; s = 2; } else if (b[0] === 0xfe && b[1] === 0xff) { le = false; s = 2; }
    return new TextDecoder(le ? 'utf-16le' : 'utf-16be').decode(b.subarray(s, s + ((b.length - s) & ~1)));
  }
  return new TextDecoder(enc === 3 ? 'utf-8' : 'latin1').decode(b);
}

const energyOf = (v: string | undefined) => {
  const n = Number(v?.trim());
  return Number.isInteger(n) && n >= 1 && n <= 10 ? n : undefined;
};

/** ID3v2.3/2.4 태그(파일 맨 앞 또는 WAV·AIFF 청크 안)에서 TKEY와 TXXX:ENERGY */
export function readId3Analysis(tag: Uint8Array): AnalysisTags {
  const out: AnalysisTags = {};
  if (tag.length < 10 || ascii(tag.subarray(0, 3)) !== 'ID3') return out;
  const ver = tag[3];
  if (ver !== 3 && ver !== 4) return out;
  const end = Math.min(tag.length, 10 + synchsafe(tag, 6));
  let o = 10;
  if (tag[5] & 0x40) o += ver === 4 ? synchsafe(tag, 10) : 4 + new DataView(tag.buffer, tag.byteOffset + 10, 4).getUint32(0);
  while (o + 10 <= end) {
    const id = ascii(tag.subarray(o, o + 4));
    if (!/^[A-Z0-9]{4}$/.test(id)) break;
    const len = ver === 4 ? synchsafe(tag, o + 4) : new DataView(tag.buffer, tag.byteOffset + o + 4, 4).getUint32(0);
    const body = tag.subarray(o + 10, Math.min(end, o + 10 + len));
    o += 10 + len;
    if (!body.length) continue;
    const decoded = text(body[0], body.subarray(1));
    if (id === 'TKEY' && out.key === undefined) out.key = decoded.replace(/\0+$/, '').trim() || undefined;
    else if (id === 'TXXX') {
      const [desc, value] = decoded.split('\0').map((s) => s.replace(/^\uFEFF/, ''));
      if (desc?.toUpperCase() === 'ENERGY' && out.energy === undefined) out.energy = energyOf(value);
    }
  }
  return out;
}

/** WAV(RIFF)·AIFF(FORM) 안의 id3 청크 */
function chunkId3(bytes: Uint8Array, little: boolean): Uint8Array | undefined {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let o = 12;
  while (o + 8 <= bytes.length) {
    const id = ascii(bytes.subarray(o, o + 4)).toLowerCase();
    const len = dv.getUint32(o + 4, little);
    if (id === 'id3 ') return bytes.subarray(o + 8, Math.min(bytes.length, o + 8 + len));
    o += 8 + len + (len & 1);
  }
  return undefined;
}

/** 지원하는 형식이 아니거나 읽을 수 없으면 빈 객체 */
export function readAnalysisTags(bytes: Uint8Array, name: string): AnalysisTags {
  try {
    if (/\.mp3$/i.test(name)) return readId3Analysis(bytes);
    if (/\.flac$/i.test(name)) {
      const c = readFlacMetadata(bytes).comments;
      return { key: c.INITIALKEY?.[0] ?? c.KEY?.[0], energy: energyOf(c.ENERGY?.[0]) };
    }
    const head = ascii(bytes.subarray(0, 4));
    if (/\.(wav|wave)$/i.test(name) && head === 'RIFF') { const t = chunkId3(bytes, true); return t ? readId3Analysis(t) : {}; }
    if (/\.(aif|aiff|aifc)$/i.test(name) && head === 'FORM') { const t = chunkId3(bytes, false); return t ? readId3Analysis(t) : {}; }
  } catch { /* 깨진 태그는 "없음"으로 본다. 쓰기 단계에서 다시 엄격하게 검사한다. */ }
  return {};
}

/** 파일 전체 바이트에서 글자 태그와 키·에너지를 함께 읽는다(쓴 뒤 확인용). 못 읽으면 빈 객체 */
export function readAllTags(bytes: Uint8Array, name: string): AudioTags & AnalysisTags {
  try {
    const head = ascii(bytes.subarray(0, 4));
    let tag: Uint8Array | undefined;
    if (/\.mp3$/i.test(name)) tag = bytes;
    else if (/\.flac$/i.test(name)) {
      const m = readFlacMetadata(bytes);
      return { ...m.tags, ...readAnalysisTags(bytes, name) };
    } else if (/\.(wav|wave)$/i.test(name) && head === 'RIFF') tag = chunkId3(bytes, true);
    else if (/\.(aif|aiff|aifc)$/i.test(name) && head === 'FORM') tag = chunkId3(bytes, false);
    if (!tag) return {};
    return { ...parseId3(tag).tags, ...readId3Analysis(tag) };
  } catch { return {}; }
}
