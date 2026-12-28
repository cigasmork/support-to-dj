/** Write analysis tags without changing audio data or unrelated metadata. */
import { keyTagValue } from '../library/keys';
import type { AnalysisResult } from './analyze';
import { DEFAULT_ENERGY_WEIGHTS, energyFrom, type EnergyWeights } from './structure';
import { BLOCK, packBlocks, readFlacMetadata, unpackVorbisComment } from '../flac/metadata';

export interface AnalysisTags { key?: string; energy?: number }
const encoder = new TextEncoder();
const concat = (...parts: Uint8Array[]) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out; };
const sync = (n: number) => new Uint8Array([(n >>> 21) & 127, (n >>> 14) & 127, (n >>> 7) & 127, n & 127]);
const readSync = (b: Uint8Array, o: number) => { if (o + 4 > b.length || b.subarray(o, o + 4).some(x => x & 128)) throw new Error('잘못된 ID3 크기입니다.'); return b[o] * 2097152 + b[o + 1] * 16384 + b[o + 2] * 128 + b[o + 3]; };
const ascii = (b: Uint8Array) => String.fromCharCode(...b);

function mp3(bytes: Uint8Array, tags: AnalysisTags): Uint8Array {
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
      if (!(id === 'TKEY' && tags.key) && !energy) frames.push(bytes.slice(pos, next));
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
  if (tags.key) frames.push(frame('TKEY', tags.key));
  if (tags.energy !== undefined) frames.push(frame('TXXX', `ENERGY\0${tags.energy}`, true));
  const body = concat(...frames); if (body.length >= 0x10000000) throw new Error('파일 형식을 안전하게 처리할 수 없습니다.');
  return concat(new Uint8Array([73, 68, 51, version, 0, 0]), sync(body.length), body, bytes.subarray(offset));
}

function flac(bytes: Uint8Array, tags: AnalysisTags): Uint8Array {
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
    return !(tags.key && ['KEY', 'INITIALKEY'].includes(key)) && !(tags.energy !== undefined && key === 'ENERGY');
  });
  if (tags.key) fields.push(encoder.encode(`INITIALKEY=${tags.key}`));
  if (tags.energy !== undefined) fields.push(encoder.encode(`ENERGY=${tags.energy}`));
  const le32 = (n: number) => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, n, true); return b; };
  const replacement = { type: BLOCK.VORBIS_COMMENT, data: concat(le32(rawVendor.length), rawVendor, le32(fields.length), ...fields.flatMap(f => [le32(f.length), f])) };
  const blocks = block ? meta.blocks.map(b => b === block ? replacement : b) : [...meta.blocks, replacement];
  return concat(packBlocks(blocks), bytes.subarray(meta.audioOffset));
}

/** RIFF/WAVE and FORM/AIFF use an ID3 chunk; retain every other chunk byte-for-byte. */
function chunked(bytes: Uint8Array, kind: 'wav' | 'aiff', tags: AnalysisTags): Uint8Array {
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

export function writeAnalysisTags(bytes: Uint8Array, name: string, tags: AnalysisTags): Uint8Array {
  if (!tags.key && tags.energy === undefined) throw new Error('파일 형식을 안전하게 처리할 수 없습니다.');
  if (tags.energy !== undefined && (!Number.isInteger(tags.energy) || tags.energy < 1 || tags.energy > 10)) throw new Error('파일 형식을 안전하게 처리할 수 없습니다.');
  if (/\.mp3$/i.test(name)) return mp3(bytes, tags);
  if (/\.flac$/i.test(name)) return flac(bytes, tags);
  if (/\.(wav|wave)$/i.test(name)) return chunked(bytes, 'wav', tags);
  if (/\.(aif|aiff|aifc)$/i.test(name)) return chunked(bytes, 'aiff', tags);
  throw new Error('파일 형식을 안전하게 처리할 수 없습니다.');
}

/** 분석 결과 → 파일에 쓸 값. 키는 "8A (Am)", 에너지는 1~10 정수 */
export function tagsFromAnalysis(r: Pick<AnalysisResult, 'key' | 'structure'>, weights: EnergyWeights = DEFAULT_ENERGY_WEIGHTS): AnalysisTags {
  const s = r.structure;
  const energy = s ? Math.max(1, Math.min(10, Math.round(s.features ? energyFrom(s.features, weights) : s.energy))) : undefined;
  return { key: keyTagValue(r.key?.camelot), energy };
}
