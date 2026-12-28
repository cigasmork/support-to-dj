/**
 * 목록 매칭: 붙여 넣은 "아티스트 - 제목" 목록을 내 라이브러리와 맞춰 본다.
 * 신청곡, 남의 트랙리스트, m3u, CSV(아티스트·제목 열)를 받는다.
 */
import type { Track } from '../library/types';

export interface ListItem {
  /** 원문에서 몇 번째 줄인지(1부터) */
  line: number;
  raw: string;
  artist: string;
  title: string;
  location?: string;
  /** 괄호 안 믹스 이름(Extended Mix, X Remix …). 없으면 undefined */
  mix?: string;
  /** "ID - ID"처럼 아직 공개 안 된 곡 */
  unknown?: boolean;
}

export type MatchStatus = 'exact' | 'version' | 'likely' | 'missing' | 'unknown';

export interface Candidate {
  track: Track;
  /** 0~1 */
  score: number;
  /** 믹스(버전)가 같은지 */
  mixOk: boolean;
}

export interface MatchResult {
  item: ListItem;
  status: MatchStatus;
  /** 점수순 후보(최대 5개). 첫 번째가 최선 */
  candidates: Candidate[];
}

export const STATUS_LABEL: Record<MatchStatus, string> = {
  exact: '있음',
  version: '다른 버전',
  likely: '확인 필요',
  missing: '없음',
  unknown: 'ID 미공개',
};

// ───────────────────────── 목록 읽기 ─────────────────────────

const AUDIO_PATH = /\.(mp3|wav|aiff?|flac|m4a|aac|ogg|opus|alac|wma)\s*$/i;
const NUMBERING = /^\s*(?:\[\d{1,3}\]|\(\d{1,3}\)|\d{1,3}\s*[.):\]]|\d{1,3}\s+(?=\S))\s*/;
const TIMESTAMP = /^\s*[[(]?\d{1,2}:\d{2}(?::\d{2})?[\])]?\s*(?:[-–—|]\s*)?/;
const TRAILING_TIME = /\s*[[(]?\d{1,2}:\d{2}(?::\d{2})?[\])]?\s*$/;
const TRAILING_LABEL = /\s*\[[^\]]*\]\s*$/;
const SEP = /\s+[-–—]{1,2}\s+|\s+[-–—]\s*|\s*[–—]\s+/;
const MIX_WORDS = /\b(mix|remix|edit|dub|version|rework|bootleg|vip|instrumental|extended|radio|club|rmx|refix|flip|acapella|remaster(?:ed)?)\b/i;

/** 한 줄에서 앞뒤 번호·시각·레이블을 떼어 낸다 */
function cleanLine(s: string): string {
  let t = s.replace(/ /g, ' ').trim();
  t = t.replace(/^[-*•·▶►]\s+/, '');
  for (let i = 0; i < 3; i++) {
    const before = t;
    t = t.replace(TIMESTAMP, '').replace(NUMBERING, '');
    if (t === before) break;
  }
  t = t.replace(TRAILING_TIME, '');
  // 1001tracklists 형식 "Artist - Title [Label]": 끝의 대괄호는 레이블. 단, 믹스 이름이면 남긴다.
  const lab = t.match(TRAILING_LABEL);
  if (lab && !MIX_WORDS.test(lab[0])) t = t.slice(0, lab.index).trim();
  return t.trim();
}

/** 제목 끝 괄호에서 믹스 이름을 꺼낸다 */
export function splitMix(title: string): { title: string; mix?: string } {
  const m = title.match(/^(.*?)\s*[([]([^()[\]]+)[)\]]\s*$/);
  if (m && MIX_WORDS.test(m[2])) return { title: m[1].trim(), mix: m[2].trim() };
  return { title: title.trim() };
}

function isIdText(s: string): boolean {
  return /^\s*(id|\?+|unknown|untitled)\s*$/i.test(s);
}

function splitCsvLine(line: string, d: string): string[] {
  const out: string[] = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') {
      if (q && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else q = !q;
    } else if (c === d && !q) {
      out.push(cur);
      cur = '';
    } else cur += c;
  }
  out.push(cur);
  return out.map((s) => s.trim());
}

const ARTIST_COL = /^(artist|artists|artist name|아티스트|가수)$/i;
const TITLE_COL = /^(title|name|track|track name|song|곡|곡명|제목)$/i;
const MIX_COL = /^(mix|version|mix name|버전)$/i;

function parseCsv(lines: string[]): ListItem[] | undefined {
  const head = lines[0];
  const d = head.includes('\t') ? '\t' : head.includes(';') && !head.includes(',') ? ';' : ',';
  const cols = splitCsvLine(head, d).map((c) => c.replace(/^﻿/, ''));
  const ai = cols.findIndex((c) => ARTIST_COL.test(c));
  const ti = cols.findIndex((c) => TITLE_COL.test(c));
  if (ai < 0 || ti < 0) return undefined;
  const mi = cols.findIndex((c) => MIX_COL.test(c));
  const out: ListItem[] = [];
  lines.forEach((raw, n) => {
    if (n === 0 || !raw.trim()) return;
    const f = splitCsvLine(raw, d);
    const artist = (f[ai] ?? '').trim();
    const t = splitMix((f[ti] ?? '').trim());
    if (!t.title && !artist) return;
    const mix = (mi >= 0 && f[mi]?.trim()) || t.mix;
    out.push({ line: n + 1, raw: raw.trim(), artist, title: t.title, mix: mix || undefined, unknown: isIdText(t.title) || undefined });
  });
  return out;
}

/** 붙여 넣은 텍스트를 곡 목록으로 */
export function parseList(text: string): ListItem[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const first = lines.find((l) => l.trim());
  if (first && /[,\t;]/.test(first)) {
    const csv = parseCsv(lines.map((l) => l));
    if (csv) return csv;
  }
  const out: ListItem[] = [];
  lines.forEach((rawLine, n) => {
    let s = rawLine.trim();
    if (!s) return;
    // EXTINF 다음의 파일 경로를 함께 보존한다.
    if (s.startsWith('#')) {
      const inf = s.match(/^#EXTINF:[^,]*,(.*)$/i);
      if (!inf) return;
      s = inf[1];
    } else if (AUDIO_PATH.test(s) && /[\\/]/.test(s)) {
      return;
    }
    const c = cleanLine(s);
    if (!c) return;
    let artist = '';
    let title = c;
    const sep = c.match(SEP);
    if (sep && sep.index! > 0) {
      artist = c.slice(0, sep.index).trim();
      title = c.slice(sep.index! + sep[0].length).trim();
    } else {
      const by = c.match(/^(.+?)\s+by\s+(.+)$/i);
      if (by) {
        title = by[1].trim();
        artist = by[2].trim();
      }
    }
    title = title.replace(/^["“”']+|["“”']+$/g, '').trim();
    // Beatport식 "Title - Extended Mix"
    let dashMix: string | undefined;
    const sep2 = title.match(SEP);
    if (sep2 && sep2.index! > 0) {
      const rest = title.slice(sep2.index! + sep2[0].length).trim();
      if (MIX_WORDS.test(rest)) {
        dashMix = rest;
        title = title.slice(0, sep2.index).trim();
      }
    }
    const t = splitMix(title);
    if (dashMix && !t.mix) t.mix = dashMix;
    if (!t.title) return;
    out.push({
      line: n + 1,
      raw: rawLine.trim(),
      artist,
      title: t.title,
      mix: t.mix,
      location: rawLine.trim().toUpperCase().startsWith('#EXTINF:') && AUDIO_PATH.test(lines[n + 1]?.trim() ?? '') ? lines[n + 1].trim() : undefined,
      unknown: isIdText(t.title) || (isIdText(artist) && /^id$/i.test(t.title)) || undefined,
    });
  });
  return out;
}

// ───────────────────────── 정규화 ─────────────────────────

/** 악센트·대소문자·특수 문자를 접는다(한글은 그대로 유지) */
export function fold(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/[’'`´]/g, '')
    .replace(/&/g, ' and ')
    .replace(/\$/g, 's')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

const FEAT = /\s*[([]?\b(?:feat\.?|ft\.?|featuring|with)\s+([^()[\]]+)[)\]]?/gi;
const ARTIST_SPLIT = /\s*(?:,|;|\/|&|\band\b|\bx\b|\bvs\.?\b|\bfeat\.?|\bft\.?|\bfeaturing\b|\bwith\b|\bpres\.?|\bpresents\b|\bmeets\b)\s*/i;
const STOP = new Set(['the', 'a', 'an', 'and', 'of', 'original', 'mix']);

/** 제목에서 feat 부분과 괄호를 떼고 핵심만 */
function titleCore(title: string): { core: string; feats: string[] } {
  const feats: string[] = [];
  let t = title.replace(FEAT, (_, who: string) => {
    feats.push(who);
    return ' ';
  });
  t = t.replace(/[([][^()[\]]*[)\]]/g, ' ');
  return { core: fold(t), feats };
}

function artistNames(artist: string, extra: string[] = []): string[] {
  const names = [artist, ...extra]
    .flatMap((a) => a.split(ARTIST_SPLIT))
    .map(fold)
    .filter(Boolean);
  return [...new Set(names)];
}

/** 같은 계열로 보는 믹스(원곡의 긴/짧은 판) */
const ORIGINALISH = /^(original|extended|club|radio|original mix|extended mix|club mix|radio edit|radio mix|extended version|original version|album version|single version|main mix)?$/;

function mixKey(mix: string | undefined): string {
  const f = fold(mix ?? '');
  return ORIGINALISH.test(f) ? '' : f.replace(/\b(mix|remix|edit|version|rmx)\b/g, ' ').replace(/\s+/g, ' ').trim();
}

function trigrams(s: string): Set<string> {
  const p = ` ${s} `;
  const g = new Set<string>();
  for (let i = 0; i < p.length - 2; i++) g.add(p.slice(i, i + 3));
  return g;
}

function dice<T>(a: Set<T>, b: Set<T>): number {
  if (!a.size && !b.size) return 1;
  if (!a.size || !b.size) return 0;
  let n = 0;
  for (const x of a) if (b.has(x)) n++;
  return (2 * n) / (a.size + b.size);
}

// 같은 문자열의 단어·3글자 집합은 한 번만 만든다(후보 수백 개 × 목록 수백 줄을 비교하므로)
const setCache = new Map<string, { tok: Set<string>; tri: Set<string> }>();
function sets(s: string) {
  let v = setCache.get(s);
  if (!v) {
    if (setCache.size > 200000) setCache.clear();
    v = { tok: new Set(s.split(' ')), tri: trigrams(s) };
    setCache.set(s, v);
  }
  return v;
}

function textSim(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const A = sets(a);
  const B = sets(b);
  return Math.max(dice(A.tok, B.tok), dice(A.tri, B.tri) * 0.97);
}

/** 아티스트 목록끼리: 질의의 이름이 곡 쪽에 얼마나 있나 */
function artistSim(q: string[], t: string[]): number {
  if (!q.length || !t.length) return 0;
  let sum = 0;
  for (const a of q) {
    let best = 0;
    for (const b of t) best = Math.max(best, textSim(a, b));
    sum += best;
  }
  // 질의 이름 기준 평균에, 곡 쪽 첫 아티스트와의 일치를 조금 더한다
  return Math.min(1, sum / q.length);
}

// ───────────────────────── 색인과 매칭 ─────────────────────────

interface Prepared {
  track: Track;
  core: string;
  artists: string[];
  /** 아티스트+리믹서 */
  allArtists: string[];
  mix: string;
}

export interface MatchIndex {
  items: Prepared[];
  byToken: Map<string, number[]>;
}

export function buildIndex(tracks: Track[]): MatchIndex {
  const items: Prepared[] = [];
  const byToken = new Map<string, number[]>();
  const add = (w: string, i: number) => {
    const a = byToken.get(w);
    if (!a) byToken.set(w, [i]);
    else if (a[a.length - 1] !== i) a.push(i);
  };
  tracks.forEach((track, i) => {
    const sm = splitMix(track.title);
    const { core, feats } = titleCore(sm.title);
    const artists = artistNames(track.artist, feats);
    const allArtists = track.remixer ? [...artists, ...artistNames(track.remixer)] : artists;
    items.push({ track, core, artists, allArtists, mix: mixKey(track.mix || sm.mix) });
    for (const w of core.split(' ')) if (w && !STOP.has(w)) add(w, i);
    for (const a of allArtists) for (const w of a.split(' ')) if (w) add(`@${w}`, i);
  });
  return { items, byToken };
}

const MAX_CANDIDATES = 600;

function fileRank(t: Track): number {
  const lossless = t.fileType && ['wav', 'aiff', 'aif', 'flac', 'alac'].includes(t.fileType) ? 1 : 0;
  return lossless * 1000 + (t.bitrateKbps ?? 0) + (t.playCount ?? 0) * 0.01;
}

function scoreOne(p: Prepared, qCore: string, qArtists: string[], qMix: string): Candidate {
  const tSim = textSim(qCore, p.core);
  let total: number;
  if (qArtists.length) {
    const aSim = Math.max(artistSim(qArtists, p.artists), artistSim(qArtists, p.allArtists) * 0.95);
    total = 0.6 * tSim + 0.4 * aSim;
  } else {
    // 아티스트를 모르면 제목만으로는 "있음"까지 올리지 않는다
    total = tSim * 0.88;
  }
  let mixOk = qMix === p.mix;
  if (!mixOk && qMix && p.mix) mixOk = textSim(qMix, p.mix) >= 0.8;
  // 질의 믹스의 리믹서가 곡의 리믹서 칸에 있으면 같은 버전
  if (!mixOk && qMix && p.track.remixer && textSim(qMix, fold(p.track.remixer)) >= 0.8) mixOk = true;
  return { track: p.track, score: total, mixOk };
}

function candidatesFor(index: MatchIndex, words: string[]): number[] {
  const hits = new Map<number, number>();
  for (const w of words) {
    const list = index.byToken.get(w);
    if (!list) continue;
    // 아주 흔한 단어는 후보를 너무 늘리므로 가중치를 낮춘다
    const weight = 1 / Math.log2(2 + list.length);
    for (const i of list) hits.set(i, (hits.get(i) ?? 0) + weight);
  }
  return [...hits.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, MAX_CANDIDATES)
    .map(([i]) => i);
}

export const EXACT = 0.9;
export const LIKELY = 0.7;

export function matchItem(index: MatchIndex, item: ListItem): MatchResult {
  if (item.unknown) return { item, status: 'unknown', candidates: [] };

  if (item.location) {
    const normalize = (s: string) => {
      let path = s.trim();
      try { if (/^file:/i.test(path)) path = decodeURIComponent(new URL(path).pathname); } catch { return ''; }
      return path.replace(/\\/g, '/').replace(/^\/(\w:)/, '$1').normalize('NFC').toLowerCase();
    };
    const path = normalize(item.location);
    const matches = path ? index.items.filter(p => p.track.location && normalize(p.track.location) === path) : [];
    if (matches.length === 1) return { item, status: 'exact', candidates: [{ track: matches[0].track, score: 1, mixOk: true }] };
  }

  const tryOrient = (artist: string, title: string, mix: string | undefined) => {
    const { core, feats } = titleCore(title);
    // 제목의 feat 아티스트는 라이브러리 태그에 빠져 있는 일이 많아서 점수에는 주 아티스트만 쓴다
    const qArtists = artistNames(artist);
    const qMix = mixKey(mix);
    const words = [
      ...core.split(' ').filter((w) => w && !STOP.has(w)),
      ...artistNames(artist, feats).flatMap((a) => a.split(' ').map((w) => `@${w}`)),
    ];
    return candidatesFor(index, words).map((i) => scoreOne(index.items[i], core, qArtists, qMix));
  };

  let cands = tryOrient(item.artist, item.title, item.mix);
  // "제목 - 아티스트"로 적힌 목록도 있으니 뒤집어서도 본다
  if (item.artist) {
    const swapped = tryOrient(item.title, item.artist, item.mix).map((c) => ({ ...c, score: c.score - 0.03 }));
    const best = new Map<string, Candidate>();
    for (const c of [...cands, ...swapped]) {
      const prev = best.get(c.track.id);
      if (!prev || c.score > prev.score) best.set(c.track.id, c);
    }
    cands = [...best.values()];
  }

  // 순위: 점수(버전 다르면 감점) → 좋은 파일 → 재생 수
  const rank = (c: Candidate) => c.score - (c.mixOk ? 0 : 0.06);
  cands = cands
    .filter((c) => c.score >= 0.45)
    .sort((a, b) => rank(b) - rank(a) || fileRank(b.track) - fileRank(a.track))
    .slice(0, 5);

  const top = cands[0];
  let status: MatchStatus = 'missing';
  if (top && top.score >= EXACT) status = top.mixOk ? 'exact' : 'version';
  else if (top && top.score >= LIKELY) status = 'likely';
  return { item, status, candidates: status === 'missing' ? cands.filter((c) => c.score >= 0.55).slice(0, 3) : cands };
}

export function matchList(index: MatchIndex, items: ListItem[]): MatchResult[] {
  return items.map((it) => matchItem(index, it));
}

/** 없는 곡을 한 줄씩(구매·다운로드 목록용) */
export function missingText(results: MatchResult[]): string {
  return results
    .filter((r) => r.status === 'missing')
    .map((r) => {
      const { artist, title, mix } = r.item;
      const t = mix ? `${title} (${mix})` : title;
      return artist ? `${artist} - ${t}` : t;
    })
    .join('\n');
}
