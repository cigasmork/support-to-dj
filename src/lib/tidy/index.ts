/**
 * 태그·장르 정리: 지저분한 태그를 고칠 제안을 만든다. 원본 파일·라이브러리는 건드리지 않고,
 * 사용자가 고른 변경만 Rekordbox XML이나 CSV로 내보낸다.
 */
import { toRekordboxXml } from '../export';
import { FAMILIES, genreFamily, normalizeGenre, type FamilyId } from '../genre/families';
import type { Platform, Track } from '../library/types';

export type TidyRule = 'space' | 'promo' | 'number' | 'artistInTitle' | 'feat' | 'caps' | 'mojibake' | 'genre' | 'mix' | 'remixer';
export type TidyField = 'title' | 'artist' | 'album' | 'genre' | 'label' | 'comment' | 'mix' | 'remixer';

export interface Change {
  trackId: string;
  field: TidyField;
  from: string;
  to: string;
  rules: TidyRule[];
}

export const RULES: Record<TidyRule, { label: string; desc: string; on: boolean }> = {
  space: { label: '공백·보이지 않는 글자', desc: '앞뒤 공백, 겹친 공백, 줄 바꿈 없는 공백(NBSP), 폭 없는 문자', on: true },
  promo: { label: '홍보 문구·URL', desc: '(Free Download), [Out Now], www.…, "Purchased at …" 같은 코멘트', on: true },
  number: { label: '제목 앞 트랙 번호', desc: '"01 - Title", "03. Title", "A1) Title"', on: true },
  artistInTitle: { label: '제목에 아티스트가 또', desc: '아티스트가 "Bicep"인데 제목이 "Bicep - Glue". 아티스트 칸이 비어 있으면 채워요', on: true },
  feat: { label: 'feat. 표기 통일', desc: 'ft / Ft. / featuring / Feat → feat.', on: true },
  caps: { label: '전부 대문자', desc: '대문자를 일반 표기로 제안해요. 고유명사나 아티스트 이름이 바뀔 수 있으므로 직접 확인하세요.', on: true },
  mojibake: { label: '깨진 글자', desc: '"CafÃ©" → "Café"처럼 인코딩이 꼬인 글자', on: true },
  genre: { label: '장르 표기 통일', desc: '"tech-house", "Tech House ", "TECH HOUSE"를 하나로. 아래 장르 표에서 바꿀 이름을 정할 수 있어요', on: true },
  mix: { label: '믹스 이름 분리', desc: '제목 "Glue (Extended Mix)" → 제목 "Glue" + 믹스 칸 "Extended Mix". 제목에 믹스를 두는 습관이면 끄세요', on: false },
  remixer: { label: '리믹서 분리', desc: '믹스 "Four Tet Remix" → 리믹서 칸 "Four Tet"(비어 있을 때만)', on: false },
};
export const RULE_ORDER: TidyRule[] = ['space', 'promo', 'number', 'artistInTitle', 'feat', 'caps', 'mojibake', 'genre', 'mix', 'remixer'];

export const FIELD_LABEL: Record<TidyField, string> = {
  title: '제목',
  artist: '아티스트',
  album: '앨범',
  genre: '장르',
  label: '레이블',
  comment: '코멘트',
  mix: '믹스',
  remixer: '리믹서',
};

// ───────────────────────── 글자 규칙 ─────────────────────────

export function fixSpace(s: string): string {
  return s
    .replace(/[​-‍⁠﻿]/g, '')
    .replace(/[  -   　\t\r\n]/g, ' ')
    .replace(/ {2,}/g, ' ')
    .replace(/([([]) /g, '$1')
    .replace(/ ([)\]])/g, '$1')
    .trim();
}

const PROMO_WORDS = String.raw`free\s*(?:download|dl)|out\s*now|promo(?:\s*only)?|exclusive|preview|snippet|official\s*(?:audio|video)|buy\s*=?\s*free|click\s*buy|hq|320\s*kbps|dl\s*link`;
const PROMO_BRACKET = new RegExp(String.raw`\s*[([][^()[\]]*\b(?:${PROMO_WORDS})\b[^()[\]]*[)\]]`, 'gi');
const PROMO_TAIL = new RegExp(String.raw`\s*[|\-–—]\s*(?:${PROMO_WORDS})\s*$`, 'i');
const URL_ANY = /\s*[([]?\s*(?:https?:\/\/|www\.)[^\s()[\]]+\s*[)\]]?/gi;
const DOMAIN_BRACKET = /\s*[([]\s*[\w-]+\.(?:com|net|org|ru|io|fm|me|to|cc|info|biz)\s*[)\]]/gi;
const PROMO_COMMENT = /^\s*(?:purchased|downloaded|bought|ripped|visit|follow|get it|buy|support|free download|promo)\b|^\s*(?:https?:\/\/|www\.)\S+\s*$|\b(?:beatport|traxsource|juno(?:download)?|bandcamp|zippyshare|soundcloud)\.(?:com|co\.uk)\b/i;
/** Mixed In Key 같은 도구가 코멘트에 넣는 키·에너지는 지우지 않는다 */
const KEEP_COMMENT = /\b(?:[1-9]|1[0-2])[AB]\b|\benergy\s*\d/i;

export function stripPromo(s: string): string {
  return s.replace(PROMO_BRACKET, '').replace(URL_ANY, ' ').replace(DOMAIN_BRACKET, '').replace(PROMO_TAIL, '').replace(/ {2,}/g, ' ').trim();
}

export function cleanComment(s: string): string {
  if (!PROMO_COMMENT.test(s) || KEEP_COMMENT.test(s)) return s;
  return '';
}

const NUMBER_PREFIX = /^\s*(?:\d{1,3}|[A-Da-d]\d)\s*(?:[.)]\s*|\s+[-–]\s+|_+\s*)(?=\S)/;

export function stripNumber(title: string): string {
  return title.replace(NUMBER_PREFIX, '');
}

const foldCmp = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/** 제목 앞의 "아티스트 - "를 뗀다. 아티스트가 비었으면 제목에서 꺼내 채운다. */
export function splitArtistTitle(artist: string, title: string): { artist: string; title: string } {
  const m = title.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  if (!m) return { artist, title };
  if (!artist.trim()) return { artist: m[1].trim(), title: m[2].trim() };
  if (foldCmp(m[1]) === foldCmp(artist)) return { artist, title: m[2].trim() };
  return { artist, title };
}

export function fixFeat(s: string): string {
  return s.replace(/\b(?:ft|feat|featuring)\b\.?\s*/gi, 'feat. ').replace(/feat\. ([)\]])/g, 'feat.$1');
}

const ACRONYMS = new Set(['DJ', 'MC', 'UK', 'USA', 'US', 'NYC', 'LA', 'VIP', 'EP', 'LP', 'II', 'III', 'IV', 'VI', 'BPM', 'ID', 'OK', 'TV', 'R&B', 'DNB', 'EDM', 'UKG', 'ATL', 'NY', 'SF', 'DC', 'XX', 'AI', 'RMX']);
const SMALL = new Set(['a', 'an', 'the', 'and', 'of', 'in', 'on', 'at', 'to', 'vs', 'vs.', 'x', 'feat.', 'or', 'for', 'by', 'with']);

/** 전부 대문자(로마자 4글자 이상)인지 */
export function isAllCaps(s: string): boolean {
  // feat. / vs. 같은 연결어는 이미 소문자로 고쳤을 수 있어 빼고 본다
  const core = s.replace(/\b(?:feat|vs)\.(?=\s|$)/g, '');
  const letters = core.match(/[A-Za-z]/g) ?? [];
  return letters.length >= 4 && !/[a-z]/.test(core);
}

export function titleCase(s: string): string {
  let first = true;
  return s.replace(/\[[^\]]*\]|[^\s([/-]+/g, (w) => {
    if (w.startsWith('[')) return w;
    const bare = w.replace(/[^\p{L}\p{N}&.]/gu, '');
    const isFirst = first;
    first = false;
    if (ACRONYMS.has(bare.toUpperCase().replace(/\.$/, '')) && bare === bare.toUpperCase()) return w;
    if (/\d/.test(w)) return w;
    const lower = w.toLowerCase();
    if (!isFirst && SMALL.has(lower)) return lower;
    return lower.replace(/\p{L}/u, (c) => c.toUpperCase());
  });
}

// CP1252 0x80~0x9F 칸의 유니코드 → 바이트
const CP1252: Record<number, number> = {
  0x20ac: 0x80, 0x201a: 0x82, 0x0192: 0x83, 0x201e: 0x84, 0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87, 0x02c6: 0x88, 0x2030: 0x89,
  0x0160: 0x8a, 0x2039: 0x8b, 0x0152: 0x8c, 0x017d: 0x8e, 0x2018: 0x91, 0x2019: 0x92, 0x201c: 0x93, 0x201d: 0x94, 0x2022: 0x95,
  0x2013: 0x96, 0x2014: 0x97, 0x02dc: 0x98, 0x2122: 0x99, 0x0161: 0x9a, 0x203a: 0x9b, 0x0153: 0x9c, 0x017e: 0x9e, 0x0178: 0x9f,
};
const MOJI_HINT = /[ÃÂÅÄâãìíë][\u0080-¿ŒœŠšŸŽžƒˆ˜–—‘-„†-•…‰‹›€™]/;

/** UTF-8을 Latin-1/CP1252로 잘못 읽어 깨진 글자를 되돌린다. 확실할 때만 바꾼다. */
export function fixMojibake(s: string): string {
  if (!MOJI_HINT.test(s)) return s;
  const bytes: number[] = [];
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    if (c <= 0xff) bytes.push(c);
    else if (CP1252[c] !== undefined) bytes.push(CP1252[c]);
    else return s;
  }
  try {
    const out = new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(bytes));
    return out !== s && !out.includes('�') ? out : s;
  } catch {
    return s;
  }
}

const MIX_PAREN = /^(.*?)\s*[([]([^()[\]]*\b(?:mix|remix|edit|dub|rework|refix|flip|bootleg|vip|version|instrumental|remaster(?:ed)?)\b[^()[\]]*)[)\]]\s*$/i;
const NOT_REMIXER = /^(original|extended|radio|club|main|album|dub|instrumental|vip|short|long|clean|dirty|acapella|12"?|7"?)$/i;

export function splitMixFromTitle(title: string): { title: string; mix?: string } {
  const m = title.match(MIX_PAREN);
  return m && m[1].trim() ? { title: m[1].trim(), mix: m[2].trim() } : { title };
}

export function remixerFromMix(mix: string): string | undefined {
  const m = mix.match(/^(.+?)\s+(?:remix|rework|refix|edit|dub|flip|bootleg|vip(?: mix)?|mix)$/i);
  if (!m || NOT_REMIXER.test(m[1].trim())) return undefined;
  return m[1].trim();
}

// ───────────────────────── 장르 ─────────────────────────

/** 장르군 대표 태그 이름(영문, DJ 앱 태그용) */
export const FAMILY_TAG: Record<FamilyId, string> = {
  'hard-techno': 'Hard Techno',
  dnb: 'Drum & Bass',
  dubstep: 'Dubstep',
  trance: 'Trance',
  psytrance: 'Psy-Trance',
  techno: 'Techno',
  'tech-house': 'Tech House',
  'deep-house': 'Deep House',
  'afro-house': 'Afro House',
  house: 'House',
  garage: 'UK Garage',
  breaks: 'Breaks',
  disco: 'Nu Disco / Disco',
  amapiano: 'Amapiano',
  reggaeton: 'Latin / Reggaeton',
  'hip-hop': 'Hip-Hop / R&B',
  downtempo: 'Downtempo',
  ambient: 'Ambient',
};

export interface GenreRow {
  /** 라이브러리에 적힌 표기(공백 정리 후) */
  raw: string;
  count: number;
  /** 같은 장르로 보는 묶음 키 */
  key: string;
  /** 같은 묶음에서 가장 많이 쓴 표기 */
  suggested: string;
  family?: FamilyId;
}

/** 장르 표기 목록과 통일 제안. 같은 묶음(대소문자·기호만 다른 것)은 가장 많이 쓴 표기로. */
export function genreRows(tracks: Track[]): GenreRow[] {
  const counts = new Map<string, number>();
  for (const t of tracks) {
    const g = fixSpace(fixMojibake(t.genre ?? ''));
    if (g) counts.set(g, (counts.get(g) ?? 0) + 1);
  }
  const groups = new Map<string, [string, number][]>();
  for (const [raw, n] of counts) {
    const k = normalizeGenre(raw);
    (groups.get(k) ?? groups.set(k, []).get(k)!).push([raw, n]);
  }
  const rows: GenreRow[] = [];
  for (const [key, list] of groups) {
    // 많이 쓴 것 → 전부 대문자가 아닌 것 → 대문자로 시작하는 것
    const best = [...list].sort((a, b) => b[1] - a[1] || Number(isAllCaps(a[0])) - Number(isAllCaps(b[0])) || Number(/^[a-z]/.test(a[0])) - Number(/^[a-z]/.test(b[0])))[0][0];
    const suggested = isAllCaps(best) ? titleCase(best) : best;
    for (const [raw, count] of list) rows.push({ raw, count, key, suggested, family: genreFamily(raw)?.id });
  }
  return rows.sort((a, b) => a.key.localeCompare(b.key) || b.count - a.count);
}

/** 장르 표의 "바꿀 이름" → 장르군 대표 이름으로 */
export function familyMap(rows: GenreRow[]): Map<string, string> {
  return new Map(rows.map((r) => [r.raw, r.family ? FAMILY_TAG[r.family] : r.suggested]));
}

export const familyLabel = (id: FamilyId) => FAMILIES[id].label;

// ───────────────────────── 곡 단위 ─────────────────────────

export interface TidyOptions {
  rules: ReadonlySet<TidyRule>;
  /** 장르 표기(공백 정리 후) → 바꿀 이름 */
  genreMap: ReadonlyMap<string, string>;
}

type Vals = Record<TidyField, string>;

export function tidyTrack(t: Track, o: TidyOptions): Change[] {
  const on = (r: TidyRule) => o.rules.has(r);
  const orig: Vals = {
    title: t.title ?? '',
    artist: t.artist ?? '',
    album: t.album ?? '',
    genre: t.genre ?? '',
    label: t.label ?? '',
    comment: t.comment ?? '',
    mix: t.mix ?? '',
    remixer: t.remixer ?? '',
  };
  const v: Vals = { ...orig };
  const why: Record<TidyField, Set<TidyRule>> = {
    title: new Set(), artist: new Set(), album: new Set(), genre: new Set(), label: new Set(), comment: new Set(), mix: new Set(), remixer: new Set(),
  };
  const step = (f: TidyField, r: TidyRule, fn: (s: string) => string) => {
    if (!on(r)) return;
    const next = fn(v[f]);
    if (next !== v[f]) {
      v[f] = next;
      why[f].add(r);
    }
  };
  const TEXT: TidyField[] = ['title', 'artist', 'album', 'label', 'mix', 'remixer'];

  for (const f of [...TEXT, 'genre', 'comment'] as TidyField[]) {
    step(f, 'mojibake', fixMojibake);
    step(f, 'space', fixSpace);
  }
  for (const f of ['title', 'artist', 'album', 'label'] as TidyField[]) step(f, 'promo', stripPromo);
  step('comment', 'promo', cleanComment);
  step('title', 'number', stripNumber);
  if (on('artistInTitle')) {
    const r = splitArtistTitle(v.artist, v.title);
    if (r.title !== v.title) {
      why.title.add('artistInTitle');
      if (r.artist !== v.artist) why.artist.add('artistInTitle');
      v.title = r.title;
      v.artist = r.artist;
    }
  }
  step('title', 'feat', fixFeat);
  step('artist', 'feat', fixFeat);
  for (const f of TEXT) step(f, 'caps', (s) => {
    // 사용자 분류와 짧거나 점으로 구분한 예명은 원래 표기를 보존한다.
    if ((f === 'artist' || f === 'remixer') && (/\[[^\]]*\]/.test(s) || /^[A-Z.\s]{1,4}$/.test(s))) return s;
    return isAllCaps(s) ? titleCase(s) : s;
  });
  if (on('genre')) {
    const key = fixSpace(fixMojibake(orig.genre));
    const to = o.genreMap.get(key);
    if (to !== undefined && to !== v.genre) {
      v.genre = to;
      why.genre.add('genre');
    }
  }
  if (on('mix')) {
    const r = splitMixFromTitle(v.title);
    if (r.mix) {
      // 믹스 칸이 비었거나 같은 내용이면 제목에서 뗀다
      if (!v.mix || foldCmp(v.mix) === foldCmp(r.mix)) {
        v.title = r.title;
        why.title.add('mix');
        if (!v.mix) {
          v.mix = r.mix;
          why.mix.add('mix');
        }
      }
    }
  }
  if (on('remixer') && !v.remixer && v.mix) {
    const who = remixerFromMix(v.mix);
    if (who) {
      v.remixer = who;
      why.remixer.add('remixer');
    }
  }

  const out: Change[] = [];
  for (const f of Object.keys(v) as TidyField[]) {
    if (v[f] !== orig[f] && why[f].size) out.push({ trackId: t.id, field: f, from: orig[f], to: v[f], rules: RULE_ORDER.filter((r) => why[f].has(r)) });
  }
  return out;
}

export function tidyLibrary(tracks: Track[], o: TidyOptions): Change[] {
  return tracks.flatMap((t) => tidyTrack(t, o));
}

export const changeKey = (c: Pick<Change, 'trackId' | 'field'>) => `${c.trackId}:${c.field}`;

/** 고른 변경을 곡에 적용한 사본 */
export function applyChanges(t: Track, changes: Change[]): Track {
  const n: Track = { ...t };
  for (const c of changes) {
    if (c.trackId !== t.id) continue;
    (n as unknown as Record<string, string | undefined>)[c.field] = c.to === '' && c.field !== 'title' && c.field !== 'artist' ? undefined : c.to;
  }
  return n;
}

/** 고친 곡만 담은 Rekordbox XML(플레이리스트 "태그 정리") */
export function tidyExport(tracks: Track[], changes: Change[]) {
  const by = new Map<string, Change[]>();
  for (const c of changes) (by.get(c.trackId) ?? by.set(c.trackId, []).get(c.trackId)!).push(c);
  const fixed = tracks.filter((t) => by.has(t.id)).map((t) => applyChanges(t, by.get(t.id)!));
  return { playlists: [{ name: '태그 정리', trackIds: fixed.map((t) => t.id) }], tracks: new Map(fixed.map((t) => [t.id, t])) };
}

export function tidyToRekordboxXml(tracks: Track[], changes: Change[], sourcePlatform: Platform) {
  const { playlists, tracks: fixed } = tidyExport(tracks, changes);
  return toRekordboxXml(playlists, fixed, { sourcePlatform, folder: 'Crate reader' });
}

/** 변경 목록 CSV(엑셀에서 열리도록 BOM 포함) */
export function changesToCsv(tracks: Track[], changes: Change[]): string {
  const byId = new Map(tracks.map((t) => [t.id, t]));
  const q = (s: string | undefined) => `"${(s ?? '').replace(/"/g, '""')}"`;
  const lines = ['파일,아티스트,제목,칸,바꾸기 전,바꾼 후,규칙'];
  for (const c of changes) {
    const t = byId.get(c.trackId);
    lines.push([q(t?.location), q(t?.artist), q(t?.title), q(FIELD_LABEL[c.field]), q(c.from), q(c.to), q(c.rules.map((r) => RULES[r].label).join(' + '))].join(','));
  }
  return '﻿' + lines.join('\r\n') + '\r\n';
}
