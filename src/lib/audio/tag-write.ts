/** Write analysis and text tags without changing audio data or unrelated metadata. */
import { keyTagValue } from '../library/keys';
import type { AnalysisResult } from './analyze';
import { DEFAULT_ENERGY_WEIGHTS, energyFrom, type EnergyWeights } from './structure';
import { BLOCK, packBlocks, readFlacMetadata, unpackVorbisComment } from '../flac/metadata';

export interface AnalysisTags { key?: string; energy?: number }

/** 파일에 쓸 수 있는 글자 태그. 빈 문자열이면 그 태그를 지운다 */
export type TextField = 'title' | 'artist' | 'album' | 'genre' | 'label' | 'remixer' | 'comment';
export const TEXT_FIELDS: TextField[] = ['title', 'artist', 'album', 'genre', 'label', 'remixer', 'comment'];
/** 바꿀 태그 묶음: 키·에너지 + 글자 태그 */
export interface TagEdits extends AnalysisTags { text?: Partial<Record<TextField, string>> }

/** ID3 프레임(COMM은 설명이 빈 기본 코멘트만) / Vorbis 이름(앞쪽이 쓸 이름, 나머지는 같은 뜻이라 함께 지운다) */
const ID3_FRAME: Record<TextField, string> = { title: 'TIT2', artist: 'TPE1', album: 'TALB', genre: 'TCON', label: 'TPUB', remixer: 'TPE4', comment: 'COMM' };
const VORBIS: Record<TextField, string[]> = {
  title: ['TITLE'], artist: ['ARTIST'], album: ['ALBUM'], genre: ['GENRE'],
  label: ['LABEL', 'ORGANIZATION', 'PUBLISHER'], remixer: ['REMIXER'], comment: ['COMMENT', 'DESCRIPTION'],
};
/** 파일에 지금 들어 있는 값(읽은 그대로) */
export type CurrentTags = AnalysisTags & Partial<Record<TextField, string>>;
export const textKeys = (t: TagEdits) => TEXT_FIELDS.filter((f) => t.text?.[f] !== undefined);
export const cleanTagText = (v: string) => v.replace(/[\u0000-\u0008\u000b-\u001f]/g, '').trim();

/** 지금 값이 바꾸려는 값과 같은가(바꾸려는 칸만 본다). 키는 대소문자·앞뒤 공백 무시, 글자는 쓸 때와 같은 정리 후 비교 */
export function tagsMatch(cur: CurrentTags, want: TagEdits): boolean {
  if (want.key !== undefined && (cur.key ?? '').trim().toLowerCase() !== want.key.trim().toLowerCase()) return false;
  if (want.energy !== undefined && cur.energy !== want.energy) return false;
  return textKeys(want).every((f) => cleanTagText(cur[f] ?? '') === cleanTagText(want.text![f]!));
}

/** COMM 프레임의 설명이 비어 있는가(iTunNORM 같은 다른 코멘트는 남긴다) */
function emptyCommDesc(body: Uint8Array): boolean {
  const enc = body[0];
  if (enc === 0 || enc === 3) return body[4] === 0;
  if (enc === 1 || enc === 2) {
    if (body[4] === 0 && body[5] === 0) return true;
    return ((body[4] === 0xff && body[5] === 0xfe) || (body[4] === 0xfe && body[5] === 0xff)) && body[6] === 0 && body[7] === 0;
  }
  return false;
}
const encoder = new TextEncoder();
const concat = (...parts: Uint8Array[]) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out; };
const sync = (n: number) => new Uint8Array([(n >>> 21) & 127, (n >>> 14) & 127, (n >>> 7) & 127, n & 127]);
const readSync = (b: Uint8Array, o: number) => { if (o + 4 > b.length || b.subarray(o, o + 4).some(x => x & 128)) throw new Error('잘못된 ID3 크기입니다.'); return b[o] * 2097152 + b[o + 1] * 16384 + b[o + 2] * 128 + b[o + 3]; };
const ascii = (b: Uint8Array) => String.fromCharCode(...b);

function mp3(bytes: Uint8Array, tags: TagEdits): Uint8Array {
  const drop = new Set(textKeys(tags).map((f) => ID3_FRAME[f]));
  let version = 3, offset = 0; const frames: Uint8Array[] = [];
  if (ascii(bytes.subarray(0, 3)) === 'ID3') {
    if (bytes.length < 10 || ![3, 4].includes(bytes[3]) || bytes[5] !== 0) throw new Error('파일 형식을 안전하게 처리할 수 없습니다.');
    version = bytes[3]; const end = 10 + readSync(bytes, 6); if (end > bytes.length) throw new Error('파일 형식을 안전하게 처리할 수 없습니다.');
    let pos = 10;
    while (pos < end) {
      if (bytes[pos] === 0) { if (bytes.subarray(pos, end).some(x => x !== 0)) throw new Error('파일 형식을 안전하게 처리할 수 없습니다.'); break; }
      if (pos + 10 > end) throw new Error('파일 형식을 안전하게 처리할 수 없습니다.');
      const id = ascii(bytes.subarray(pos, pos + 4));
      if (!/^[A-Z0-9]{4}$/.test(id)) throw new Error('파일 형식을 안전하게 처리할 수 없습니다.');
      const size = version === 4 ? readSync(bytes, pos + 4) : new DataView(bytes.buffer, bytes.byteOffset + pos + 4, 4).getUint32(0);
      const next = pos + 10 + size; if (next > end) throw new Error('파일 형식을 안전하게 처리할 수 없습니다.');
      const body = bytes.subarray(pos + 10, next);
      let energy = false;
      if (id === 'TXXX' && tags.energy !== undefined) {
        // Only recognize simple Latin-1/UTF-8 descriptions; keep other TXXX frames intact.
        if ((bytes[pos + 8] | bytes[pos + 9]) !== 0) throw new Error('파일 형식을 안전하게 처리할 수 없습니다.');
        if (body[0] === 0 || body[0] === 3) { const zero = body.indexOf(0, 1); energy = zero >= 0 && new TextDecoder().decode(body.subarray(1, zero)).toUpperCase() === 'ENERGY'; }
        else if (body[0] === 1 || body[0] === 2) {
          let endName = 1; while (endName + 1 < body.length && (body[endName] || body[endName + 1])) endName += 2;
          const raw = body.subarray(1, endName); const le = body[0] === 1 && raw[0] === 255 && raw[1] === 254;
          energy = new TextDecoder(le ? 'utf-16le' : 'utf-16be').decode(raw).replace(/^\uFEFF/, '').toUpperCase() === 'ENERGY';
        }
      }
      let text = drop.has(id) && id !== 'COMM';
      if (id === 'COMM' && drop.has('COMM')) {
        if ((bytes[pos + 8] | bytes[pos + 9]) !== 0) throw new Error('파일 형식을 안전하게 처리할 수 없습니다.');
        text = body.length >= 5 && emptyCommDesc(body);
      }
      if (!(id === 'TKEY' && tags.key) && !energy && !text) frames.push(bytes.slice(pos, next));
      pos = next;
    }
    offset = end;
  }
  if (offset + 2 > bytes.length || bytes[offset] !== 0xff || (bytes[offset + 1] & 0xe0) !== 0xe0) throw new Error('파일 형식을 안전하게 처리할 수 없습니다.');
  const frame = (id: string, value: string, userText = false) => {
    // UTF-16 with BOM works in both ID3v2.3 and v2.4.
    const encoded = userText ? value.replace('\0', '\0\uFEFF') : value;
    const text = new Uint8Array(3 + encoded.length * 2); text.set([1, 255, 254]); for (let i = 0; i < encoded.length; i++) { text[3 + i * 2] = encoded.charCodeAt(i) & 255; text[4 + i * 2] = encoded.charCodeAt(i) >>> 8; }
    const size = version === 4 ? sync(text.length) : new Uint8Array([text.length >>> 24, text.length >>> 16, text.length >>> 8, text.length]);
    return concat(encoder.encode(id), size, new Uint8Array(2), text);
  };
  // 새 프레임은 앞에 둔다(같은 종류 프레임이 여럿이면 첫 번째를 읽는 프로그램이 많다)
  const added: Uint8Array[] = [];
  if (tags.key) added.push(frame('TKEY', tags.key));
  if (tags.energy !== undefined) added.push(frame('TXXX', `ENERGY\0${tags.energy}`, true));
  for (const f of textKeys(tags)) {
    const v = cleanTagText(tags.text![f]!);
    if (!v) continue;
    if (f === 'comment') {
      // COMM: 인코딩(UTF-16) + 언어 "eng" + 빈 설명(BOM + 00 00) + 본문(BOM + UTF-16LE)
      const body = new Uint8Array(1 + 3 + 4 + 2 + v.length * 2);
      body.set([1, 101, 110, 103, 255, 254, 0, 0, 255, 254]);
      for (let i = 0; i < v.length; i++) { body[10 + i * 2] = v.charCodeAt(i) & 255; body[11 + i * 2] = v.charCodeAt(i) >>> 8; }
      const size = version === 4 ? sync(body.length) : new Uint8Array([body.length >>> 24, body.length >>> 16, body.length >>> 8, body.length]);
      added.push(concat(encoder.encode('COMM'), size, new Uint8Array(2), body));
    } else added.push(frame(ID3_FRAME[f], v));
  }
  frames.unshift(...added);
  const body = concat(...frames); if (body.length >= 0x10000000) throw new Error('파일 형식을 안전하게 처리할 수 없습니다.');
  return concat(new Uint8Array([73, 68, 51, version, 0, 0]), sync(body.length), body, bytes.subarray(offset));
}

function flac(bytes: Uint8Array, tags: TagEdits): Uint8Array {
  const dropKeys = new Set(textKeys(tags).flatMap((f) => VORBIS[f]));
  // Reject prefixed ID3: leaving conflicting key values in two tag systems is misleading.
  if (ascii(bytes.subarray(0, 4)) !== 'fLaC') throw new Error('파일 형식을 안전하게 처리할 수 없습니다.');
  let p = 4, last = false;
  while (!last) { if (p + 4 > bytes.length) throw new Error('파일 형식을 안전하게 처리할 수 없습니다.'); last = !!(bytes[p] & 128); const len = bytes[p + 1] * 65536 + bytes[p + 2] * 256 + bytes[p + 3]; p += 4 + len; if (p > bytes.length) throw new Error('파일 형식을 안전하게 처리할 수 없습니다.'); }
  const meta = readFlacMetadata(bytes);
  if (meta.blocks.some(b => b.type === BLOCK.VORBIS_COMMENT && b.data.length < 8) || meta.blocks.filter(b => b.type === BLOCK.VORBIS_COMMENT).length > 1) throw new Error('파일 형식을 안전하게 처리할 수 없습니다.');
  const block = meta.blocks.find(b => b.type === BLOCK.VORBIS_COMMENT);
  const comment = block ? unpackVorbisComment(block.data) : { vendor: 'crate reader', fields: [] as [string, string][] };
  const rawFields: Uint8Array[] = [];
  let rawVendor = encoder.encode('crate reader');
  if (block) { // Verify every declared comment before rewriting; malformed input must not lose tags.
    const d = block.data, v = new DataView(d.buffer, d.byteOffset, d.byteLength); let i = 0;
    const length = () => { if (i + 4 > d.length) throw new Error('파일 형식을 안전하게 처리할 수 없습니다.'); const n = v.getUint32(i, true); i += 4; return n; };
    const vendorLength = length(); rawVendor = d.slice(i, i + vendorLength); i += vendorLength; if (i > d.length) throw new Error('파일 형식을 안전하게 처리할 수 없습니다.'); const count = length();
    for (let j = 0; j < count; j++) { const n = length(); const start = i; i += n; if (i > d.length) throw new Error('파일 형식을 안전하게 처리할 수 없습니다.'); rawFields.push(d.slice(start, i)); }
    if (i !== d.length || comment.fields.length !== count) throw new Error('파일 형식을 안전하게 처리할 수 없습니다.');
  }
  const fields = rawFields.filter(raw => {
    const eq = raw.indexOf(61);
    const key = eq < 0 ? '' : new TextDecoder().decode(raw.subarray(0, eq)).toUpperCase();
    return !(tags.key && ['KEY', 'INITIALKEY'].includes(key)) && !(tags.energy !== undefined && key === 'ENERGY') && !dropKeys.has(key);
  });
  for (const f of textKeys(tags)) { const v = cleanTagText(tags.text![f]!); if (v) fields.push(encoder.encode(`${VORBIS[f][0]}=${v}`)); }
  if (tags.key) fields.push(encoder.encode(`INITIALKEY=${tags.key}`));
  if (tags.energy !== undefined) fields.push(encoder.encode(`ENERGY=${tags.energy}`));
  const le32 = (n: number) => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, n, true); return b; };
  const replacement = { type: BLOCK.VORBIS_COMMENT, data: concat(le32(rawVendor.length), rawVendor, le32(fields.length), ...fields.flatMap(f => [le32(f.length), f])) };
  const blocks = block ? meta.blocks.map(b => b === block ? replacement : b) : [...meta.blocks, replacement];
  return concat(packBlocks(blocks), bytes.subarray(meta.audioOffset));
}

/** RIFF/WAVE and FORM/AIFF use an ID3 chunk; retain every other chunk byte-for-byte. */
function chunked(bytes: Uint8Array, kind: 'wav' | 'aiff', tags: TagEdits): Uint8Array {
  const little = kind === 'wav';
  const expected = little ? 'RIFF' : 'FORM';
  const form = ascii(bytes.subarray(8, 12));
  if (bytes.length < 12 || ascii(bytes.subarray(0, 4)) !== expected ||
      (little ? form !== 'WAVE' : !['AIFF', 'AIFC'].includes(form))) throw new Error('지원하지 않는 WAV 또는 AIFF 형식입니다.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(4, little) + 8 !== bytes.length) throw new Error('파일 크기 정보가 올바르지 않아 태그를 저장할 수 없습니다.');
  const chunks: Uint8Array[] = [];
  let offset = 12, oldTag: Uint8Array | undefined;
  while (offset < bytes.length) {
    if (offset + 8 > bytes.length) throw new Error('파일 청크가 잘렸습니다.');
    const id = ascii(bytes.subarray(offset, offset + 4));
    const length = view.getUint32(offset + 4, little);
    const end = offset + 8 + length + (length & 1);
    if (end > bytes.length) throw new Error('파일 청크가 잘렸습니다.');
    if (id.toLowerCase() === 'id3 ') {
      if (oldTag) throw new Error('ID3 태그가 여러 개여서 안전하게 저장할 수 없습니다.');
      oldTag = bytes.slice(offset + 8, offset + 8 + length);
      if (ascii(oldTag.subarray(0, 3)) !== 'ID3') throw new Error('ID3 태그를 읽을 수 없습니다.');
    } else chunks.push(bytes.slice(offset, end));
    offset = end;
  }
  // Reuse the same conservative ID3 parser and writer, then discard the sentinel.
  const sentinel = new Uint8Array([0xff, 0xfb, 0x90, 0]);
  const tagged = mp3(concat(oldTag ?? new Uint8Array(), sentinel), tags);
  const id3 = tagged.subarray(0, tagged.length - sentinel.length);
  const chunk = new Uint8Array(8 + id3.length + (id3.length & 1));
  chunk.set(encoder.encode(little ? 'id3 ' : 'ID3 '));
  new DataView(chunk.buffer).setUint32(4, id3.length, little);
  chunk.set(id3, 8);
  const out = concat(bytes.subarray(0, 12), ...chunks, chunk);
  if (out.length - 8 > 0xffffffff) throw new Error('파일이 너무 큽니다.');
  new DataView(out.buffer).setUint32(4, out.length - 8, little);
  return out;
}

export function writeAnalysisTags(bytes: Uint8Array, name: string, tags: TagEdits): Uint8Array {
  if (!tags.key && tags.energy === undefined && !textKeys(tags).length) throw new Error('파일 형식을 안전하게 처리할 수 없습니다.');
  if (tags.energy !== undefined && (!Number.isInteger(tags.energy) || tags.energy < 1 || tags.energy > 10)) throw new Error('파일 형식을 안전하게 처리할 수 없습니다.');
  if (/\.mp3$/i.test(name)) return mp3(bytes, tags);
  if (/\.flac$/i.test(name)) return flac(bytes, tags);
  if (/\.(wav|wave)$/i.test(name)) return chunked(bytes, 'wav', tags);
  if (/\.(aif|aiff|aifc)$/i.test(name)) return chunked(bytes, 'aiff', tags);
  throw new Error('파일 형식을 안전하게 처리할 수 없습니다.');
}

/** 분석 결과 → 파일에 쓸 값. 키는 "8A (Am)", 에너지는 1~10 정수 */
export function tagsFromAnalysis(r: { key?: Pick<NonNullable<AnalysisResult['key']>, 'camelot'>; structure?: Pick<NonNullable<AnalysisResult['structure']>, 'energy' | 'features'> }, weights: EnergyWeights = DEFAULT_ENERGY_WEIGHTS): AnalysisTags {
  const s = r.structure;
  const energy = s ? Math.max(1, Math.min(10, Math.round(s.features ? energyFrom(s.features, weights) : s.energy))) : undefined;
  return { key: keyTagValue(r.key?.camelot), energy };
}
