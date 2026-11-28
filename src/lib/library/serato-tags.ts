/**
 * Serato 큐·비트그리드 읽기. Serato는 큐를 database V2가 아니라 각 음원 파일의 태그에 저장한다.
 *   - MP3: ID3v2 GEOB "Serato Markers2", "Serato BeatGrid"  (WAV·AIFF도 ID3 청크 안에 같은 GEOB)
 *   - FLAC: Vorbis 코멘트 SERATO_MARKERS_V2, SERATO_BEATGRID
 *   - M4A: 자유 형식 아톰 ----:com.serato.dj:markersv2, :beatgrid
 * FLAC·M4A 값은 base64로 감싼 "application/octet-stream\0\0Serato Markers2\0" + GEOB 데이터다.
 *
 * Markers2(GEOB 데이터): 0x01 0x01 + base64 텍스트(줄바꿈, 패딩 빠짐) → 0x01 0x01 + 항목들
 *   항목 = 이름(널 끝) + 길이 uint32 BE + 내용
 *   CUE   : 00, 번호, 위치 ms(u32), 00, RGB, 00 00, 이름(UTF-8, 널 끝)
 *   LOOP  : 00, 번호, 시작 ms(u32), 끝 ms(u32), FF×4, 00 RGB, 00, 잠금, 이름(널 끝)
 *   COLOR : 00, RGB(곡 색)
 * BeatGrid: 01 00, 개수 u32, 마커들(마지막 전: 위치 f32·박 수 u32 / 마지막: 위치 f32·BPM f32), 끝 1바이트
 * 형식 출처: holzhaus/serato-tags 문서(역공학 기록).
 */
import { BLOCK, unpackVorbisComment } from '../flac/metadata';
import type { BeatgridMarker, Cue } from './types';

export interface SeratoTags {
  cues: Cue[];
  beatgrid: BeatgridMarker[];
  /** 곡 색(#rrggbb) */
  color?: string;
}

const hex = (r: number, g: number, b: number) => `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
const latin1 = new TextDecoder('latin1');
const utf8 = new TextDecoder('utf-8');

function b64decode(s: string): Uint8Array {
  let t = s.replace(/[^A-Za-z0-9+/]/g, '');
  // Serato는 패딩을 빼고 쓰기도 한다(길이 % 4 == 1이면 "A=="를 붙인다는 알려진 처리)
  t += t.length % 4 === 1 ? 'A==' : '='.repeat((4 - (t.length % 4)) % 4);
  const bin = atob(t);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const cstr = (b: Uint8Array, o: number): [string, number] => {
  let e = o;
  while (e < b.length && b[e] !== 0) e++;
  return [utf8.decode(b.subarray(o, e)), e + 1];
};

/** GEOB 데이터 "Serato Markers2" → 큐·루프·곡 색 */
export function parseMarkers2(data: Uint8Array): Pick<SeratoTags, 'cues' | 'color'> {
  const cues: Cue[] = [];
  let color: string | undefined;
  if (data.length < 3) return { cues };
  // 앞 2바이트(01 01) 뒤 base64 텍스트, 널에서 끝
  let end = 2;
  while (end < data.length && data[end] !== 0) end++;
  const payload = b64decode(latin1.decode(data.subarray(2, end)));
  const dv = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  let o = 2; // 01 01
  while (o < payload.length) {
    const [name, next] = cstr(payload, o);
    if (!name) break;
    if (next + 4 > payload.length) break;
    const len = dv.getUint32(next);
    const d = payload.subarray(next + 4, next + 4 + len);
    const ddv = new DataView(d.buffer, d.byteOffset, d.byteLength);
    if (name === 'CUE' && d.length >= 13) {
      cues.push({
        type: 'cue',
        hotcue: d[1],
        startSec: ddv.getUint32(2) / 1000,
        color: hex(d[7], d[8], d[9]),
        ...(cstr(d, 12)[0] ? { name: cstr(d, 12)[0] } : {}),
      });
    } else if (name === 'LOOP' && d.length >= 21) {
      const n = cstr(d, 20)[0];
      cues.push({ type: 'loop', hotcue: null, startSec: ddv.getUint32(2) / 1000, endSec: ddv.getUint32(6) / 1000, ...(n ? { name: n } : {}) });
    } else if (name === 'COLOR' && d.length >= 4) {
      color = hex(d[1], d[2], d[3]);
    }
    o = next + 4 + len;
  }
  cues.sort((a, b) => a.startSec - b.startSec);
  return { cues, color };
}

/** GEOB 데이터 "Serato BeatGrid" → 비트그리드 */
export function parseBeatgrid(data: Uint8Array): BeatgridMarker[] {
  if (data.length < 6) return [];
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const n = dv.getUint32(2);
  const out: BeatgridMarker[] = [];
  let o = 6;
  const pos: { sec: number; beats?: number; bpm?: number }[] = [];
  for (let i = 0; i < n && o + 8 <= data.length; i++, o += 8) {
    const sec = dv.getFloat32(o);
    if (i < n - 1) pos.push({ sec, beats: dv.getUint32(o + 4) });
    else pos.push({ sec, bpm: dv.getFloat32(o + 4) });
  }
  for (let i = 0; i < pos.length; i++) {
    const p = pos[i];
    const bpm = p.bpm ?? (p.beats && pos[i + 1] ? (p.beats * 60) / (pos[i + 1].sec - p.sec) : undefined);
    if (bpm && Number.isFinite(bpm) && bpm > 0) out.push({ startSec: Math.round(p.sec * 1000) / 1000, bpm: Math.round(bpm * 100) / 100 });
  }
  return out;
}

/** "application/octet-stream\0\0Serato Markers2\0" + 데이터(FLAC·M4A에서 base64를 푼 것) → 설명과 데이터 */
function unwrapGeobLike(b: Uint8Array): { desc: string; data: Uint8Array } | undefined {
  let o = 0;
  const [, a] = cstr(b, o); // mime
  o = a;
  const [, f] = cstr(b, o); // 파일 이름(비어 있음)
  o = f;
  const [desc, d] = cstr(b, o);
  return desc ? { desc, data: b.subarray(d) } : undefined;
}

function apply(out: SeratoTags, desc: string, data: Uint8Array) {
  if (desc === 'Serato Markers2') {
    const m = parseMarkers2(data);
    out.cues = m.cues;
    out.color = m.color;
  } else if (desc === 'Serato BeatGrid') {
    out.beatgrid = parseBeatgrid(data);
  }
}

// ── ID3v2 ──
const syncsafe = (b: Uint8Array, o: number) => (b[o] << 21) | (b[o + 1] << 14) | (b[o + 2] << 7) | b[o + 3];
const deUnsync = (b: Uint8Array) => {
  const out: number[] = [];
  for (let i = 0; i < b.length; i++) {
    out.push(b[i]);
    if (b[i] === 0xff && b[i + 1] === 0x00) i++;
  }
  return Uint8Array.from(out);
};

/** ID3v2 태그(머리 포함)에서 Serato GEOB 읽기 */
export function seratoFromId3(tag: Uint8Array, out: SeratoTags = { cues: [], beatgrid: [] }): SeratoTags {
  if (tag.length < 10 || latin1.decode(tag.subarray(0, 3)) !== 'ID3') return out;
  const ver = tag[3];
  const flags = tag[5];
  let body = tag.subarray(10, 10 + syncsafe(tag, 6));
  if (ver === 3 && flags & 0x80) body = deUnsync(body);
  let o = 0;
  if (flags & 0x40) o += ver === 4 ? syncsafe(body, 0) : 4 + ((body[0] << 24) | (body[1] << 16) | (body[2] << 8) | body[3]);
  while (o + 10 <= body.length) {
    const id = latin1.decode(body.subarray(o, o + 4));
    if (!/^[A-Z0-9]{4}$/.test(id)) break;
    const size = ver === 4 ? syncsafe(body, o + 4) : (body[o + 4] << 24) | (body[o + 5] << 16) | (body[o + 6] << 8) | body[o + 7];
    const fflags = (body[o + 8] << 8) | body[o + 9];
    let fr = body.subarray(o + 10, o + 10 + size);
    o += 10 + size;
    if (id !== 'GEOB') continue;
    if (ver === 4) {
      if (fflags & 0x0001) fr = fr.subarray(4); // 데이터 길이 표시
      if (fflags & 0x0002) fr = deUnsync(fr);
    }
    const enc = fr[0];
    let p = 1;
    while (p < fr.length && fr[p] !== 0) p++; // MIME(latin1)
    p++;
    const wide = enc === 1 || enc === 2;
    const skipStr = (q: number): [string, number] => {
      if (!wide) {
        let e = q;
        while (e < fr.length && fr[e] !== 0) e++;
        return [latin1.decode(fr.subarray(q, e)), e + 1];
      }
      let e = q;
      while (e + 1 < fr.length && !(fr[e] === 0 && fr[e + 1] === 0)) e += 2;
      return [new TextDecoder(enc === 2 ? 'utf-16be' : 'utf-16').decode(fr.subarray(q, e)), e + 2];
    };
    const [, afterName] = skipStr(p);
    const [desc, afterDesc] = skipStr(afterName);
    apply(out, desc, fr.subarray(afterDesc));
  }
  return out;
}

/** FLAC Vorbis 코멘트 블록 내용에서 */
export function seratoFromVorbis(block: Uint8Array, out: SeratoTags = { cues: [], beatgrid: [] }): SeratoTags {
  for (const [k, v] of unpackVorbisComment(block).fields) {
    const key = k.toUpperCase();
    if (key !== 'SERATO_MARKERS_V2' && key !== 'SERATO_BEATGRID') continue;
    const g = unwrapGeobLike(b64decode(v));
    if (g) apply(out, g.desc, g.data);
  }
  return out;
}

/** MP4 moov 아톰 내용에서(----:com.serato.dj:markersv2 / beatgrid) */
export function seratoFromMoov(moov: Uint8Array, out: SeratoTags = { cues: [], beatgrid: [] }): SeratoTags {
  const dv = new DataView(moov.buffer, moov.byteOffset, moov.byteLength);
  const walk = (s: number, e: number) => {
    let o = s;
    while (o + 8 <= e) {
      const size = dv.getUint32(o);
      const type = latin1.decode(moov.subarray(o + 4, o + 8));
      const end = size === 0 ? e : o + size;
      if (size < 8 || end > e) break;
      if (type === 'udta' || type === 'ilst') walk(o + 8, end);
      else if (type === 'meta') walk(o + 12, end);
      else if (type === '----') {
        let mean = '',
          name = '';
        let data: Uint8Array | undefined;
        let q = o + 8;
        while (q + 8 <= end) {
          const sz = dv.getUint32(q);
          const t = latin1.decode(moov.subarray(q + 4, q + 8));
          if (sz < 8) break;
          if (t === 'mean') mean = latin1.decode(moov.subarray(q + 12, q + sz));
          else if (t === 'name') name = latin1.decode(moov.subarray(q + 12, q + sz));
          else if (t === 'data') data = moov.subarray(q + 16, q + sz);
          q += sz;
        }
        if (mean === 'com.serato.dj' && data && (name === 'markersv2' || name === 'beatgrid')) {
          const g = unwrapGeobLike(b64decode(latin1.decode(data)));
          if (g) apply(out, g.desc, g.data);
        }
      }
      o = end;
    }
  };
  walk(0, moov.length);
  return out;
}

// ── 파일에서 태그 부분만 읽기 ──
const readAt = async (f: Blob, s: number, n: number) => new Uint8Array(await f.slice(s, s + n).arrayBuffer());

/** 음원 파일의 태그 부분만 읽어 Serato 큐·비트그리드를 찾는다. 없으면 undefined */
export async function readSeratoTags(file: Blob): Promise<SeratoTags | undefined> {
  const out: SeratoTags = { cues: [], beatgrid: [] };
  const head = await readAt(file, 0, 12);
  const tag4 = latin1.decode(head.subarray(0, 4));
  if (latin1.decode(head.subarray(0, 3)) === 'ID3') {
    const h = await readAt(file, 0, 10);
    seratoFromId3(await readAt(file, 0, 10 + syncsafe(h, 6)), out);
  } else if (tag4 === 'fLaC') {
    let o = 4;
    for (let i = 0; i < 64 && o + 4 <= file.size; i++) {
      const h = await readAt(file, o, 4);
      const last = h[0] & 0x80;
      const type = h[0] & 0x7f;
      const len = (h[1] << 16) | (h[2] << 8) | h[3];
      if (type === BLOCK.VORBIS_COMMENT) seratoFromVorbis(await readAt(file, o + 4, len), out);
      o += 4 + len;
      if (last) break;
    }
  } else if (tag4 === 'RIFF' || tag4 === 'FORM') {
    const little = tag4 === 'RIFF';
    let o = 12;
    for (let i = 0; i < 256 && o + 8 <= file.size; i++) {
      const h = await readAt(file, o, 8);
      const id = latin1.decode(h.subarray(0, 4));
      const dv = new DataView(h.buffer);
      const size = dv.getUint32(4, little);
      if (id.toLowerCase() === 'id3 ') seratoFromId3(await readAt(file, o + 8, size), out);
      o += 8 + size + (size & 1);
    }
  } else if (latin1.decode(head.subarray(4, 8)) === 'ftyp') {
    let o = 0;
    for (let i = 0; i < 64 && o + 8 <= file.size; i++) {
      const h = await readAt(file, o, 16);
      const dv = new DataView(h.buffer);
      let size = dv.getUint32(0);
      const type = latin1.decode(h.subarray(4, 8));
      let hdr = 8;
      if (size === 1) {
        size = Number(dv.getBigUint64(8));
        hdr = 16;
      } else if (size === 0) size = file.size - o;
      if (size < 8) break;
      if (type === 'moov') {
        seratoFromMoov(await readAt(file, o + hdr, size - hdr), out);
        break;
      }
      o += size;
    }
  }
  return out.cues.length || out.beatgrid.length ? out : undefined;
}
