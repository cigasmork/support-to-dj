/**
 * 스마트 크레이트: 규칙(장르·BPM·키·에너지·추가 시기·재생 기록 …)으로 곡을 골라 자동 플레이리스트를 만든다.
 * 규칙만 저장하므로 라이브러리를 새로 넣으면 내용이 저절로 바뀐다.
 */
import { genreFamily, FAMILIES, type FamilyId } from '../genre/families';
import { computeEnergies, type Energy } from '../harmony/energy';
import { isLossless } from '../gig/checks';
import type { ParsedLibrary, Track } from '../library/types';

/** 1A, 1B, 2A … 12B */
export const CAMELOT_ORDER = Array.from({ length: 24 }, (_, i) => `${Math.floor(i / 2) + 1}${i % 2 ? 'B' : 'A'}`);

export type Field =
  | 'family'
  | 'genre'
  | 'bpm'
  | 'key'
  | 'energy'
  | 'year'
  | 'added'
  | 'played'
  | 'plays'
  | 'rating'
  | 'format'
  | 'bitrate'
  | 'cues'
  | 'playlist'
  | 'text';

export type Op =
  | 'is' // family, key, playlist: 목록 중 하나
  | 'not' // family, key, playlist: 목록에 없음
  | 'contains' // genre, text
  | 'notContains'
  | 'between' // 숫자: min~max(한쪽만 있어도 됨)
  | 'within' // added, played: 최근 N일 안
  | 'olderThan' // added, played: N일보다 오래
  | 'never' // played: 한 번도 안 틈
  | 'lossless'
  | 'lossy'
  | 'has' // cues
  | 'none';

export interface Rule {
  field: Field;
  op: Op;
  /** contains 계열 문자열 */
  text?: string;
  /** text 규칙이 볼 칸 */
  where?: 'any' | 'artist' | 'title' | 'label' | 'comment' | 'album';
  min?: number;
  max?: number;
  days?: number;
  /** family id, Camelot 키, 플레이리스트 id 목록 */
  list?: string[];
}

export type SortKey = 'bpm' | 'key' | 'energy' | 'added' | 'played' | 'plays' | 'rating' | 'title' | 'artist';

export interface CrateDef {
  id: string;
  name: string;
  /** 모든 규칙을 만족(all) 또는 하나라도(any) */
  match: 'all' | 'any';
  rules: Rule[];
  sort: SortKey;
  desc?: boolean;
  /** 최대 곡 수(정렬 뒤 자름) */
  limit?: number;
  /** 자동 크레이트의 묶음 이름(장르, 템포 …). 내 크레이트는 undefined */
  group?: string;
}

export const FIELD_LABEL: Record<Field, string> = {
  family: '장르군',
  genre: '장르 태그',
  bpm: 'BPM',
  key: '키',
  energy: '에너지',
  year: '발매 연도',
  added: '추가한 날',
  played: '마지막 재생',
  plays: '재생 수',
  rating: '별점',
  format: '파일 형식',
  bitrate: '비트레이트',
  cues: '핫큐',
  playlist: '플레이리스트',
  text: '글자',
};

export const SORT_LABEL: Record<SortKey, string> = {
  bpm: 'BPM',
  key: '키(카멜롯 순)',
  energy: '에너지',
  added: '추가한 날',
  played: '마지막 재생',
  plays: '재생 수',
  rating: '별점',
  title: '제목',
  artist: '아티스트',
};

/** 필드마다 쓸 수 있는 연산자(첫 번째가 기본값) */
export const FIELD_OPS: Record<Field, Op[]> = {
  family: ['is', 'not'],
  genre: ['contains', 'notContains'],
  bpm: ['between'],
  key: ['is', 'not'],
  energy: ['between'],
  year: ['between'],
  added: ['within', 'olderThan'],
  played: ['within', 'olderThan', 'never'],
  plays: ['between'],
  rating: ['between'],
  format: ['lossless', 'lossy'],
  bitrate: ['between'],
  cues: ['has', 'none'],
  playlist: ['is', 'not'],
  text: ['contains', 'notContains'],
};

export const OP_LABEL: Record<Op, string> = {
  is: '다음 중 하나',
  not: '다음이 아님',
  contains: '포함',
  notContains: '포함 안 함',
  between: '범위',
  within: '최근',
  olderThan: '오래전',
  never: '한 번도 안 틈',
  lossless: '무손실',
  lossy: '손실 압축',
  has: '있음',
  none: '없음',
};

/** 규칙 평가에 필요한, 라이브러리마다 한 번 계산하는 값 */
export interface CrateContext {
  now: number;
  energies: Map<string, Energy>;
  families: Map<string, FamilyId | undefined>;
  /** 플레이리스트 id → 곡 id 집합 */
  members: Map<string, Set<string>>;
  /** 곡 id → 추가한 지/마지막 재생한 지 며칠(날짜 파싱을 한 번만) */
  added: Map<string, number | undefined>;
  played: Map<string, number | undefined>;
}

const DAY = 86400000;
const daysAgo = (iso: string | undefined, now: number) => {
  if (!iso) return undefined;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? undefined : (now - ms) / DAY;
};

export function makeContext(lib: ParsedLibrary, now = Date.now()): CrateContext {
  const families = new Map<string, FamilyId | undefined>();
  const added = new Map<string, number | undefined>();
  const played = new Map<string, number | undefined>();
  for (const t of lib.tracks) {
    families.set(t.id, genreFamily(t.genre)?.id);
    added.set(t.id, daysAgo(t.dateAdded, now));
    played.set(t.id, daysAgo(t.lastPlayed, now));
  }
  return {
    added,
    played,
    now,
    energies: computeEnergies(lib.tracks),
    families,
    members: new Map(lib.playlists.map((p) => [p.id, new Set(p.trackIds)])),
  };
}

const fold = (s: string | undefined) => (s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

function inRange(v: number | undefined, r: Rule): boolean {
  if (v === undefined || Number.isNaN(v)) return false;
  if (r.min !== undefined && v < r.min) return false;
  if (r.max !== undefined && v > r.max) return false;
  return true;
}

function textOf(t: Track, where: Rule['where']): string {
  switch (where) {
    case 'artist':
      return fold(`${t.artist} ${t.remixer ?? ''}`);
    case 'title':
      return fold(`${t.title} ${t.mix ?? ''}`);
    case 'label':
      return fold(t.label);
    case 'comment':
      return fold(t.comment);
    case 'album':
      return fold(t.album);
    default:
      return fold([t.artist, t.title, t.mix, t.remixer, t.album, t.label, t.genre, t.comment, t.grouping].filter(Boolean).join(' '));
  }
}

export function testRule(t: Track, r: Rule, ctx: CrateContext): boolean {
  switch (r.field) {
    case 'family': {
      const f = ctx.families.get(t.id) ?? 'none';
      const hit = (r.list ?? []).includes(f);
      return r.op === 'not' ? !hit : hit;
    }
    case 'genre':
    case 'text': {
      const needle = fold(r.text).trim();
      if (!needle) return true;
      const hay = r.field === 'genre' ? fold(t.genre) : textOf(t, r.where);
      // 쉼표로 여러 개를 적으면 그중 하나
      const hit = needle.split(/\s*,\s*/).filter(Boolean).some((n) => hay.includes(n));
      return r.op === 'notContains' ? !hit : hit;
    }
    case 'bpm':
      return inRange(t.bpm, r);
    case 'energy':
      return inRange(ctx.energies.get(t.id)?.value, r);
    case 'year':
      return inRange(t.year, r);
    case 'plays':
      return inRange(t.playCount ?? 0, r);
    case 'rating':
      return inRange(t.rating ?? 0, r);
    case 'bitrate':
      return inRange(t.bitrateKbps, r);
    case 'key': {
      const hit = !!t.camelot && (r.list ?? []).includes(t.camelot);
      return r.op === 'not' ? !hit && !!t.camelot : hit;
    }
    case 'added': {
      const d = ctx.added.get(t.id);
      if (d === undefined) return false;
      return r.op === 'within' ? d <= (r.days ?? 30) : d > (r.days ?? 365);
    }
    case 'played': {
      if (r.op === 'never') return !t.playCount && !t.lastPlayed;
      const d = ctx.played.get(t.id);
      if (r.op === 'within') return d !== undefined && d <= (r.days ?? 30);
      // 오래전: 한 번도 안 튼 곡도 포함(재생 날짜가 없는 곡)
      return d === undefined || d > (r.days ?? 180);
    }
    case 'format':
      return r.op === 'lossless' ? isLossless(t) : !!t.fileType && !isLossless(t);
    case 'cues': {
      const n = t.cues.filter((c) => c.hotcue !== null).length;
      return r.op === 'has' ? n > 0 : n === 0;
    }
    case 'playlist': {
      const hit = (r.list ?? []).some((id) => ctx.members.get(id)?.has(t.id));
      return r.op === 'not' ? !hit : hit;
    }
  }
}

const keyIndex = new Map(CAMELOT_ORDER.map((k, i) => [k, i]));

function sortValue(t: Track, key: SortKey, ctx: CrateContext): number | string | undefined {
  switch (key) {
    case 'bpm':
      return t.bpm;
    case 'key':
      return t.camelot ? keyIndex.get(t.camelot) : undefined;
    case 'energy':
      return ctx.energies.get(t.id)?.value;
    case 'added':
      return t.dateAdded;
    case 'played':
      return t.lastPlayed;
    case 'plays':
      return t.playCount ?? 0;
    case 'rating':
      return t.rating ?? 0;
    case 'title':
      return fold(t.title);
    case 'artist':
      return fold(t.artist);
  }
}

/** 크레이트에 드는 곡(정렬·개수 제한 적용). 값이 없는 곡은 항상 맨 뒤. */
export function evalCrate(def: CrateDef, tracks: Track[], ctx: CrateContext): Track[] {
  const rules = def.rules;
  const hit = rules.length
    ? tracks.filter((t) => (def.match === 'any' ? rules.some((r) => testRule(t, r, ctx)) : rules.every((r) => testRule(t, r, ctx))))
    : [];
  const dir = def.desc ? -1 : 1;
  const withV = hit.map((t) => ({ t, v: sortValue(t, def.sort, ctx) }));
  withV.sort((a, b) => {
    if (a.v === undefined) return b.v === undefined ? 0 : 1;
    if (b.v === undefined) return -1;
    if (a.v < b.v) return -dir;
    if (a.v > b.v) return dir;
    // 같으면 BPM → 제목 순으로 안정적으로
    return (a.t.bpm ?? 0) - (b.t.bpm ?? 0) || a.t.title.localeCompare(b.t.title);
  });
  const out = withV.map((x) => x.t);
  return def.limit ? out.slice(0, def.limit) : out;
}

/** 규칙을 사람이 읽는 한 줄로 */
export function describeRule(r: Rule, lib?: ParsedLibrary): string {
  const f = FIELD_LABEL[r.field];
  const range = (unit = '') =>
    r.min !== undefined && r.max !== undefined
      ? `${r.min}~${r.max}${unit}`
      : r.min !== undefined
        ? `${r.min}${unit} 이상`
        : r.max !== undefined
          ? `${r.max}${unit} 이하`
          : '전체';
  switch (r.field) {
    case 'family': {
      const names = (r.list ?? []).map((id) => (id === 'none' ? '장르 없음' : (FAMILIES[id as FamilyId]?.label ?? id)));
      return `${f} ${r.op === 'not' ? '≠' : '='} ${names.join(', ') || '(없음)'}`;
    }
    case 'genre':
    case 'text':
      return `${r.field === 'text' && r.where && r.where !== 'any' ? WHERE_LABEL[r.where] : f}에 "${r.text ?? ''}" ${r.op === 'notContains' ? '없음' : '포함'}`;
    case 'bpm':
      return `${f} ${range()}`;
    case 'energy':
    case 'year':
    case 'plays':
      return `${f} ${range(r.field === 'plays' ? '회' : '')}`;
    case 'rating':
      return `${f} ${range('★')}`;
    case 'bitrate':
      return `${f} ${range('kbps')}`;
    case 'key':
      return `${f} ${r.op === 'not' ? '≠' : '='} ${(r.list ?? []).join(', ') || '(없음)'}`;
    case 'added':
      return `${f}: ${r.op === 'within' ? `최근 ${r.days ?? 30}일 안` : `${r.days ?? 365}일보다 오래`}`;
    case 'played':
      return r.op === 'never' ? '한 번도 안 튼 곡' : `${f}: ${r.op === 'within' ? `최근 ${r.days ?? 30}일 안` : `${r.days ?? 180}일 넘음(안 튼 곡 포함)`}`;
    case 'format':
      return r.op === 'lossless' ? '무손실 파일' : '손실 압축 파일';
    case 'cues':
      return r.op === 'has' ? '핫큐 있음' : '핫큐 없음';
    case 'playlist': {
      const names = (r.list ?? []).map((id) => lib?.playlists.find((p) => p.id === id)?.name ?? id);
      return `${r.op === 'not' ? '이 플레이리스트에 없음' : '이 플레이리스트에 있음'}: ${names.join(', ')}`;
    }
  }
}

export const WHERE_LABEL: Record<NonNullable<Rule['where']>, string> = {
  any: '모든 칸',
  artist: '아티스트',
  title: '제목',
  label: '레이블',
  comment: '코멘트',
  album: '앨범',
};

/** 새 규칙의 기본값 */
export function defaultRule(field: Field, lib?: ParsedLibrary): Rule {
  const op = FIELD_OPS[field][0];
  switch (field) {
    case 'family':
      return { field, op, list: [] };
    case 'key':
      return { field, op, list: [] };
    case 'playlist':
      return { field, op, list: lib?.playlists[0] ? [lib.playlists[0].id] : [] };
    case 'bpm':
      return { field, op, min: 120, max: 128 };
    case 'energy':
      return { field, op, min: 6, max: 8 };
    case 'year':
      return { field, op, min: new Date().getFullYear() - 2 };
    case 'plays':
      return { field, op, min: 1 };
    case 'rating':
      return { field, op, min: 4 };
    case 'bitrate':
      return { field, op, min: 320 };
    case 'added':
      return { field, op, days: 30 };
    case 'played':
      return { field, op, days: 30 };
    case 'genre':
    case 'text':
      return { field, op, text: '', where: 'any' };
    default:
      return { field, op };
  }
}

// ───────────────────────── 자동 크레이트 ─────────────────────────

const MIN_SIZE = 3;

const TEMPO_BANDS: [string, number | undefined, number | undefined][] = [
  ['~99', undefined, 99.99],
  ['100~114', 100, 114.99],
  ['115~121', 115, 121.99],
  ['122~125', 122, 125.99],
  ['126~129', 126, 129.99],
  ['130~134', 130, 134.99],
  ['135~144', 135, 144.99],
  ['145~', 145, undefined],
];

const ENERGY_BANDS: [string, number, number][] = [
  ['웜업 (1~4)', 1, 4.49],
  ['그루브 (4.5~6)', 4.5, 6.49],
  ['피크 (6.5~8)', 6.5, 8.49],
  ['하드 (8.5~10)', 8.5, 10],
];

/**
 * 라이브러리를 보고 쓸 만한 크레이트를 자동으로 만든다. 곡이 MIN_SIZE개 미만인 크레이트는 뺀다.
 * id는 내용 기준이라 같은 라이브러리면 항상 같다(선택 상태를 기억하기 좋게).
 */
export function autoCrates(lib: ParsedLibrary, ctx: CrateContext): { def: CrateDef; tracks: Track[] }[] {
  const out: { def: CrateDef; tracks: Track[] }[] = [];
  const add = (group: string, id: string, name: string, rules: Rule[], sort: SortKey, extra: Partial<CrateDef> = {}) => {
    const def: CrateDef = { id: `auto:${id}`, name, match: 'all', rules, sort, group, ...extra };
    const tracks = evalCrate(def, lib.tracks, ctx);
    if (tracks.length >= MIN_SIZE) out.push({ def, tracks });
  };

  // 장르군(곡 많은 순)
  const famCount = new Map<string, number>();
  for (const f of ctx.families.values()) famCount.set(f ?? 'none', (famCount.get(f ?? 'none') ?? 0) + 1);
  [...famCount.entries()]
    .sort((a, b) => b[1] - a[1])
    .forEach(([f]) =>
      add('장르', `family:${f}`, f === 'none' ? '장르 없음' : FAMILIES[f as FamilyId].label, [{ field: 'family', op: 'is', list: [f] }], 'bpm'),
    );

  for (const [label, min, max] of TEMPO_BANDS) add('템포', `bpm:${label}`, `${label} BPM`, [{ field: 'bpm', op: 'between', min, max }], 'key');

  for (const [label, min, max] of ENERGY_BANDS) add('에너지', `energy:${min}`, label, [{ field: 'energy', op: 'between', min, max }], 'bpm');

  add('추가 시기', 'added:30', '최근 30일에 넣은 곡', [{ field: 'added', op: 'within', days: 30 }], 'added', { desc: true });
  add('추가 시기', 'added:90', '최근 90일에 넣은 곡', [{ field: 'added', op: 'within', days: 90 }], 'added', { desc: true });
  add('추가 시기', 'added:365', '올해 넣은 곡(최근 1년)', [{ field: 'added', op: 'within', days: 365 }], 'added', { desc: true });

  const hasPlays = lib.tracks.some((t) => t.playCount);
  if (hasPlays) {
    add('재생 기록', 'plays:heavy', '헤비 로테이션 (많이 튼 50곡)', [{ field: 'plays', op: 'between', min: 1 }], 'plays', { desc: true, limit: 50 });
    add('재생 기록', 'plays:never', '한 번도 안 튼 곡', [{ field: 'played', op: 'never' }], 'added', { desc: true });
    add(
      '재생 기록',
      'plays:rediscover',
      '다시 꺼낼 곡 (★4 이상, 반년 넘게 안 틈)',
      [
        { field: 'rating', op: 'between', min: 4 },
        { field: 'played', op: 'olderThan', days: 180 },
      ],
      'rating',
      { desc: true },
    );
  }
  if (lib.tracks.some((t) => t.rating)) add('재생 기록', 'rating:5', '별 다섯 개', [{ field: 'rating', op: 'between', min: 5 }], 'plays', { desc: true });

  add('파일', 'format:lossless', '무손실 파일만', [{ field: 'format', op: 'lossless' }], 'artist');
  add('파일', 'cues:none', '핫큐 없는 곡 (준비 필요)', [{ field: 'cues', op: 'none' }], 'plays', { desc: true });

  // 키: 카멜롯 순서대로
  for (const k of CAMELOT_ORDER) add('키', `key:${k}`, k, [{ field: 'key', op: 'is', list: [k] }], 'bpm');

  return out;
}

export const AUTO_GROUPS = ['장르', '템포', '에너지', '추가 시기', '재생 기록', '파일', '키'];

/** 내 크레이트 id */
export const newCrateId = () => `my:${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
