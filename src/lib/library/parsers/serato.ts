/**
 * Serato "database V2"(Music/_Serato_/database V2)와 크레이트(.crate) 파서. 둘 다 바이너리다.
 *
 * 레코드 = [태그 4바이트 ASCII][길이 uint32 빅엔디언][데이터]
 * 최상위: "vrsn"(버전 문자열) 다음에 "otrk"(트랙 하나)가 반복된다. otrk 안에 필드 레코드가 들어 있다.
 * 필드 이름 첫 글자가 타입을 뜻한다.
 *   t = 텍스트(UTF-16BE), p = 경로(UTF-16BE), u = uint32, s = uint16, b = 1바이트, o/r = 중첩 레코드
 * 주요 필드: pfil 경로, tsng 제목, tart 아티스트, talb 앨범, tgen 장르, tlen "06:01.50", tbit "320.0kbps",
 *   tsmp "44.1k", tbpm, tkey, tcom 코멘트, tgrp, tlbl, ttyr 연도, tcmp, trmx, uadd 추가 시각(유닉스초), ttyp 파일 형식
 * 크레이트: "otrk" 안에 "ptrk"(경로)만 있다. 파일 이름의 "%%"가 하위 크레이트 구분자다(Sets%%Peak.crate).
 */
import { camelotFromText, energyFromText, toCamelot } from '../keys';
import type { ParsedLibrary, Playlist, ResolvedOptions, Track } from '../types';
import { LibraryError } from '../types';
import {
  VIDEO_EXT,
  fileTypeOf,
  idAllocator,
  isTooShort,
  isoFromUnix,
  newSkipCounts,
  parseClock,
  positive,
  round2,
  str,
  titleFromPath,
  toNum,
  yearOf,
} from '../util';

interface Rec {
  tag: string;
  start: number;
  len: number;
}

const utf16 = new TextDecoder('utf-16be');

function readRecords(u8: Uint8Array, dv: DataView, start: number, end: number): { recs: Rec[]; truncated: boolean } {
  const recs: Rec[] = [];
  let o = start;
  while (o + 8 <= end) {
    const tag = String.fromCharCode(u8[o], u8[o + 1], u8[o + 2], u8[o + 3]);
    const len = dv.getUint32(o + 4);
    const d = o + 8;
    if (d + len > end) return { recs, truncated: true };
    recs.push({ tag, start: d, len });
    o = d + len;
  }
  return { recs, truncated: false };
}

function text(u8: Uint8Array, r: Rec): string {
  return utf16.decode(u8.subarray(r.start, r.start + r.len)).replace(/\u0000+$/g, '');
}

function view(bytes: Uint8Array) {
  return { u8: bytes, dv: new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength) };
}

/** 파일 첫 레코드가 vrsn이면 그 버전 문자열을 돌려준다. */
export function seratoVersion(bytes: Uint8Array): string | undefined {
  if (bytes.length < 8 || String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]) !== 'vrsn') return undefined;
  const { u8, dv } = view(bytes);
  const len = dv.getUint32(4);
  if (8 + len > bytes.length) return undefined;
  return text(u8, { tag: 'vrsn', start: 8, len });
}

/** "320.0kbps" → 320 */
function kbps(s: string | undefined): number | undefined {
  const n = toNum(/[\d.,]+/.exec(s ?? '')?.[0]);
  return positive(n !== undefined ? Math.round(n) : undefined);
}

/** "44.1k" → 44100, "48000" → 48000 */
function sampleRate(s: string | undefined): number | undefined {
  const m = /([\d.]+)\s*(k)?/i.exec(s ?? '');
  if (!m) return undefined;
  const n = Number(m[1]);
  return positive(Math.round(m[2] ? n * 1000 : n));
}

/** "13.8MB" → 바이트(근삿값) */
function sizeBytes(s: string | undefined): number | undefined {
  const m = /([\d.]+)\s*([KMG]?)B?/i.exec(s ?? '');
  if (!m) return undefined;
  const mult = { '': 1, K: 1024, M: 1024 ** 2, G: 1024 ** 3 }[m[2].toUpperCase() as '' | 'K' | 'M' | 'G'];
  return positive(Math.round(Number(m[1]) * mult));
}

/** Serato 경로는 드라이브 루트 기준 상대 경로다("Users/me/a.mp3"). 비교용으로 정규화한다. */
export function normalizeSeratoPath(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase();
}

export function parseSerato(bytes: Uint8Array, opts: ResolvedOptions): ParsedLibrary {
  const { u8, dv } = view(bytes);
  const { recs, truncated } = readRecords(u8, dv, 0, u8.length);
  if (!recs.length || recs[0].tag !== 'vrsn') {
    throw new LibraryError('unknown_format', 'Serato 데이터베이스 파일이 아닙니다. _Serato_ 폴더의 "database V2" 파일을 넣어 주세요.');
  }
  const appVersion = text(u8, recs[0]);

  const skipped = newSkipCounts();
  const tracks: Track[] = [];
  const allocate = idAllocator();

  recs.forEach((r, i) => {
    if (r.tag !== 'otrk') return;
    const f: Record<string, string | number> = {};
    for (const fr of readRecords(u8, dv, r.start, r.start + r.len).recs) {
      const c = fr.tag[0];
      if (c === 't' || c === 'p') f[fr.tag] = text(u8, fr);
      else if (c === 'u' && fr.len >= 4) f[fr.tag] = dv.getUint32(fr.start);
      else if (c === 's' && fr.len >= 2) f[fr.tag] = dv.getUint16(fr.start);
      else if (c === 'b' && fr.len >= 1) f[fr.tag] = u8[fr.start];
    }
    const s = (k: string) => str(typeof f[k] === 'string' ? f[k] : undefined);
    const n = (k: string) => (typeof f[k] === 'number' ? (f[k] as number) : undefined);

    const rawPath = s('pfil');
    if (!rawPath) return;
    const location = /^[A-Za-z]:/.test(rawPath) || rawPath.startsWith('/') ? rawPath : `/${rawPath}`;
    const fileType = str(s('ttyp')?.toLowerCase()) ?? fileTypeOf(location);
    if (fileType && VIDEO_EXT.has(fileType)) {
      skipped.nonMusic++;
      return;
    }
    const durationSec = parseClock(s('tlen'));
    if (isTooShort(durationSec, opts)) {
      skipped.tooShort++;
      return;
    }

    const comment = s('tcom');
    const keyRaw = s('tkey');
    tracks.push({
      id: allocate(normalizeSeratoPath(rawPath), i),
      title: s('tsng') ?? titleFromPath(location) ?? 'Untitled',
      artist: s('tart') ?? '',
      album: s('talb'),
      genre: s('tgen'),
      label: s('tlbl'),
      remixer: s('trmx'),
      composer: s('tcmp'),
      grouping: s('tgrp'),
      comment,
      bpm: round2(positive(toNum(s('tbpm')))),
      keyRaw,
      camelot: toCamelot(keyRaw) ?? camelotFromText(comment),
      energy: energyFromText(comment),
      durationSec,
      bitrateKbps: kbps(s('tbit')),
      sampleRateHz: sampleRate(s('tsmp')),
      fileSizeBytes: sizeBytes(s('tsiz')),
      fileType,
      year: yearOf(s('ttyr')),
      dateAdded: isoFromUnix(n('uadd') ?? toNum(s('tadd'))),
      location,
      // database V2에는 큐가 없다. 큐는 각 음원 파일의 태그(GEOB "Serato Markers2")에 들어 있다.
      cues: [],
      beatgrid: [],
    });
  });

  if (!tracks.length) {
    throw new LibraryError(
      'empty',
      'Serato 파일에서 트랙을 찾지 못했습니다. 음악 폴더 안 _Serato_ 폴더의 "database V2" 파일을 넣어 주세요.',
    );
  }

  const warnings = ['Serato 큐 포인트와 재생 횟수는 database V2에 없어서 불러오지 않았습니다.'];
  if (truncated) warnings.unshift('파일 끝부분이 잘려 있어서 일부 트랙을 읽지 못했을 수 있습니다.');
  return { platform: 'serato', appVersion, tracks, playlists: [], skipped, warnings };
}

/** .crate 파일에서 트랙 경로 목록을 읽는다. */
export function parseSeratoCrate(bytes: Uint8Array): string[] {
  const { u8, dv } = view(bytes);
  const paths: string[] = [];
  for (const r of readRecords(u8, dv, 0, u8.length).recs) {
    if (r.tag !== 'otrk') continue;
    for (const fr of readRecords(u8, dv, r.start, r.start + r.len).recs) {
      if (fr.tag === 'ptrk') {
        const p = str(text(u8, fr));
        if (p) paths.push(p);
      }
    }
  }
  return paths;
}

/** "Sets%%Peak Time.crate" → { path: ['Sets'], name: 'Peak Time' } */
export function crateName(fileName: string): { path: string[]; name: string } {
  const parts = fileName.replace(/\.crate$/i, '').split('%%').map((p) => p.trim()).filter(Boolean);
  const name = parts.pop() ?? '크레이트';
  return { path: parts, name };
}

/** 크레이트를 라이브러리 트랙에 연결해 플레이리스트로 만든다. 없는 트랙 수도 돌려준다. */
export function cratesToPlaylists(
  lib: ParsedLibrary,
  crates: { fileName: string; paths: string[] }[],
): { playlists: Playlist[]; missing: number } {
  const byPath = new Map(lib.tracks.map((t) => [normalizeSeratoPath(t.location ?? ''), t.id]));
  let missing = 0;
  const playlists = crates.map((c, i) => {
    const { path, name } = crateName(c.fileName);
    const trackIds: string[] = [];
    for (const p of c.paths) {
      const id = byPath.get(normalizeSeratoPath(p));
      if (id) trackIds.push(id);
      else missing++;
    }
    return { id: `crate${i}`, name, path, trackIds };
  });
  return { playlists, missing };
}
