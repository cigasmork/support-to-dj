/**
 * 태그로 새 파일 이름 만들기. 규칙 예: "{artist} - {title}<, {camelot}>".
 * - {토큰}: 값이 없으면 그 이름은 만들 수 없다(막힘).
 * - <...>: 안의 토큰이 하나라도 비면 통째로 뺀다. "<"와 ">"는 파일 이름에 쓸 수 없는 문자라 글자 그대로와 헷갈리지 않는다.
 */
import { parseId3 } from '../flac/id3';
import type { AudioTags } from '../flac/types';
import { readFlacMetadata } from '../flac/metadata';
import { camelotToNoteName, toCamelot } from '../library/keys';
import { readId3Analysis } from './read-tags';

export interface NameInfo {
  artist?: string;
  title?: string;
  album?: string;
  label?: string;
  year?: string;
  remixer?: string;
  /** Camelot 코드("8A") */
  camelot?: string;
  bpm?: number;
  energy?: number;
  /** 지금 파일 이름(확장자 뺀 것) */
  name: string;
}

export const TOKENS: { token: string; label: string }[] = [
  { token: 'artist', label: '아티스트' },
  { token: 'title', label: '제목' },
  { token: 'camelot', label: '키(8A)' },
  { token: 'key', label: '키(Am)' },
  { token: 'bpm', label: 'BPM' },
  { token: 'energy', label: '에너지' },
  { token: 'album', label: '앨범' },
  { token: 'label', label: '레이블' },
  { token: 'year', label: '연도' },
  { token: 'remixer', label: '리믹서' },
  { token: 'name', label: '지금 이름' },
];

export const PRESETS: { label: string; template: string }[] = [
  { label: '아티스트 - 제목', template: '{artist} - {title}' },
  { label: '키 - 아티스트 - 제목', template: '{camelot} - {artist} - {title}' },
  { label: '아티스트 - 제목 (키, BPM)', template: '{artist} - {title} ({camelot}<, {bpm}>)' },
  { label: 'BPM 키 아티스트 - 제목', template: '{bpm} {camelot} {artist} - {title}' },
];

function value(info: NameInfo, token: string): string | undefined {
  switch (token) {
    case 'camelot': return info.camelot;
    case 'key': return camelotToNoteName(info.camelot);
    case 'bpm': return info.bpm ? String(Math.round(info.bpm)) : undefined;
    case 'energy': return info.energy !== undefined ? String(info.energy) : undefined;
    case 'artist': case 'title': case 'album': case 'label': case 'year': case 'remixer': case 'name': {
      const v = info[token]?.trim();
      return v || undefined;
    }
    default: return undefined;
  }
}

/** 파일 이름에 못 쓰는 문자를 비슷한 글자로 바꾸고 공백을 정리한다 */
export function cleanName(s: string): string {
  return s
    .replace(/[\u0000-\u001f]/g, '')
    .replace(/\s*:\s*/g, ' - ')
    .replace(/[\\/|]/g, '-')
    .replace(/"/g, "'")
    .replace(/[*?<>]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/^[\s.]+|[\s.]+$/g, '');
}

const utf8 = (s: string) => new TextEncoder().encode(s).length;

export type RenderResult = { name: string } | { missing: string[] } | { error: string };

/** 규칙으로 새 파일 이름(확장자 포함)을 만든다. 확장자는 지금 것을 그대로 쓴다. */
export function renderName(template: string, info: NameInfo, ext: string): RenderResult {
  if (/[<>]/.test(template.replace(/<[^<>]*>/g, ''))) return { error: '"<"와 ">"는 짝을 맞춰 써야 합니다.' };
  const unknown = [...template.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).filter((t) => !TOKENS.some((x) => x.token === t));
  if (unknown.length) return { error: `모르는 항목: ${unknown.map((t) => `{${t}}`).join(', ')}` };
  const fill = (part: string, missing: string[]) => part.replace(/\{(\w+)\}/g, (_, t: string) => {
    const v = value(info, t);
    if (v === undefined) { missing.push(t); return ''; }
    return cleanName(v);
  });
  // 선택 구간(<...>)과 나머지를 따로 채운다(태그 값 안의 "{...}"가 다시 바뀌지 않도록 한 번씩만)
  const missing: string[] = [];
  let out = '';
  for (const m of template.matchAll(/<([^<>]*)>|[^<]+/g)) {
    if (m[1] === undefined) { out += fill(m[0], missing); continue; }
    const miss: string[] = [];
    const part = fill(m[1], miss);
    if (!miss.length) out += part;
  }
  let base = cleanName(out);
  if (missing.length) return { missing: [...new Set(missing)] };
  if (!base) return { error: '이름이 비었습니다.' };
  // 255바이트 제한: 넘치면 뒤를 자른다(확장자는 남긴다)
  while (utf8(base + ext) > 240) base = base.slice(0, -1).trimEnd();
  return { name: base + ext };
}

/* ---------- 파일에서 이름 정보 읽기: 큰 파일 전체를 읽지 않도록 태그가 있는 부분만 ---------- */

const ascii = (b: Uint8Array) => String.fromCharCode(...b);
const bytes = async (f: Blob, start: number, end: number) => new Uint8Array(await f.slice(start, end).arrayBuffer());
const synchsafe = (b: Uint8Array, o: number) => ((b[o] & 127) << 21) | ((b[o + 1] & 127) << 14) | ((b[o + 2] & 127) << 7) | (b[o + 3] & 127);

async function headId3(f: Blob): Promise<Uint8Array | undefined> {
  const h = await bytes(f, 0, 10);
  if (h.length < 10 || ascii(h.subarray(0, 3)) !== 'ID3') return undefined;
  return bytes(f, 0, 10 + synchsafe(h, 6));
}

/** WAV(RIFF)·AIFF(FORM)의 청크 머리만 훑어서 id3 청크를 찾는다 */
async function chunkId3(f: Blob, little: boolean): Promise<Uint8Array | undefined> {
  let o = 12;
  for (let i = 0; i < 1000 && o + 8 <= f.size; i++) {
    const h = await bytes(f, o, o + 8);
    const len = new DataView(h.buffer).getUint32(4, little);
    if (ascii(h.subarray(0, 4)).toLowerCase() === 'id3 ') return bytes(f, o + 8, o + 8 + len);
    o += 8 + len + (len & 1);
  }
  return undefined;
}

function fromId3(tag: Uint8Array | undefined): FileTags {
  if (!tag) return {};
  const t = parseId3(tag).tags;
  const a = readId3Analysis(tag);
  return { ...t, key: t.key ?? a.key, energy: a.energy };
}

export type FileTags = AudioTags & { energy?: number };

/** 파일 태그 전체(제목·아티스트·…·키·에너지). 큰 파일도 태그가 있는 부분만 읽는다. 못 읽으면 빈 객체 */
export async function readFileTags(file: File): Promise<FileTags> {
  try {
    const head = ascii(await bytes(file, 0, 4));
    if (/\.mp3$/i.test(file.name)) return fromId3(await headId3(file));
    if (/\.flac$/i.test(file.name)) {
      const start = head === 'ID3' ? (await headId3(file))!.length : 0;
      // 메타데이터 블록은 앞쪽에 모여 있다. 큰 커버 그림이 있으면 더 읽는다
      for (const size of [1 << 20, 16 << 20, file.size]) {
        try {
          const m = readFlacMetadata(await bytes(file, start, start + size));
          const e = Number(m.comments.ENERGY?.[0]);
          return { ...m.tags, energy: Number.isInteger(e) && e >= 1 && e <= 10 ? e : undefined };
        } catch { if (size >= file.size) break; }
      }
      return {};
    }
    if (/\.(wav|wave)$/i.test(file.name) && head === 'RIFF') return fromId3(await chunkId3(file, true));
    if (/\.(aif|aiff|aifc)$/i.test(file.name) && head === 'FORM') return fromId3(await chunkId3(file, false));
  } catch { /* 태그를 못 읽으면 빈 값 */ }
  return {};
}

/** 파일 태그에서 이름에 쓸 값을 읽는다. 못 읽으면 지금 이름만 */
export async function readNameInfo(file: File): Promise<NameInfo> {
  const name = file.name.replace(/\.[^.]+$/, '');
  const t = await readFileTags(file);
  const bpm = Number(t.bpm);
  return {
    name,
    artist: t.artist, title: t.title, album: t.album, label: t.label, year: t.year, remixer: t.remixer,
    camelot: toCamelot(t.key),
    bpm: Number.isFinite(bpm) && bpm > 0 ? bpm : undefined,
    energy: t.energy,
  };
}
