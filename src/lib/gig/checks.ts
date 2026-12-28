/**
 * Gig check: 공연 전 라이브러리(또는 플레이리스트 하나) 점검.
 * 항목마다 순수 함수 하나가 (곡 목록, 문맥) → Issue[]를 돌려준다.
 */
import { tempoFit } from '../harmony/camelot';
import { genreFamily, inBpmRange } from '../genre/families';
import type { Platform, Track } from '../library/types';

export type CheckId =
  | 'lowBitrate'
  | 'suspect320'
  | 'noBpm'
  | 'noKey'
  | 'bpmOctave'
  | 'noCues'
  | 'noBeatgrid'
  | 'bpmFlow'
  | 'duplicate'
  | 'metadata'
  | 'forgotten';

/** critical·warn은 준비도 점수에 들어간다. tidy(정리)·tip(추천)은 안 들어간다. */
export type Severity = 'critical' | 'warn' | 'tidy' | 'tip';

export interface Issue {
  check: CheckId;
  trackId: string;
  severity: Severity;
  /** 곡마다 다른 한 줄 설명(예: "192kbps", "64 → 128 BPM?") */
  detail: string;
  /** 중복 그룹 키(duplicate만) */
  group?: string;
  /** 중복 그룹에서 남길 곡이면 true(duplicate만) */
  keep?: boolean;
}

export interface CheckContext {
  /** 라이브러리 전체 점검인지, 플레이리스트 하나(공연용)인지 */
  scope: 'library' | 'playlist';
  platform: Platform;
  /** 잊힌 곡 판단 기준 시각 */
  now: Date;
  /** 라이브러리 전체 BPM 중앙값(장르가 없을 때 BPM 오류 판단에 씀) */
  libraryBpmMedian?: number;
  /** 라이브러리 어딘가에 재생 수가 기록돼 있는지(없으면 잊힌 곡 점검을 건너뜀) */
  hasPlayCounts: boolean;
}

export interface CheckMeta {
  id: CheckId;
  label: string;
  /** 왜 문제인지 한 줄 */
  why: string;
  severity: Severity;
  /** 준비도 점수에 넣는지 */
  scored: boolean;
  /** 플레이리스트 점검에서만 */
  playlistOnly?: boolean;
}

export const CHECKS: Record<CheckId, CheckMeta> = {
  noBpm: { id: 'noBpm', label: 'BPM 없음', why: '싱크와 템포 맞추기가 안 됩니다.', severity: 'critical', scored: true },
  lowBitrate: {
    id: 'lowBitrate',
    label: '낮은 비트레이트',
    why: '라이브러리에 기록된 손실 압축 비트레이트가 320kbps 미만인 곡입니다. 256 미만은 더 주의해서 표시합니다. 코덱과 원본에 따라 음질이 달라지므로 수치만으로 판단할 수 없습니다.',
    severity: 'critical',
    scored: true,
  },
  suspect320: {
    id: 'suspect320',
    label: '의심스러운 320',
    why: '태그는 320kbps인데 파일 크기로 계산한 실제 비트레이트가 한참 낮습니다. 낮은 음질을 다시 인코딩한 파일일 수 있습니다.',
    severity: 'warn',
    scored: true,
  },
  bpmOctave: {
    id: 'bpmOctave',
    label: 'BPM 두 배/절반 오류',
    why: '분석이 템포를 반이나 두 배로 잡으면 싱크가 엉뚱하게 맞춰집니다.',
    severity: 'warn',
    scored: true,
  },
  noKey: { id: 'noKey', label: '키 없음', why: '화성 믹싱(Key wheel, Set builder)에서 빠집니다.', severity: 'warn', scored: true },
  noCues: {
    id: 'noCues',
    label: '핫큐 없음',
    why: '공연 중에 들어갈 지점을 바로 찾을 수 없습니다.',
    severity: 'warn',
    scored: true,
    playlistOnly: true,
  },
  noBeatgrid: {
    id: 'noBeatgrid',
    label: '비트그리드 없음',
    why: '분석이 안 된 곡이라 싱크·퀀타이즈·루프가 박자에 맞지 않습니다.',
    severity: 'warn',
    scored: true,
  },
  bpmFlow: {
    id: 'bpmFlow',
    label: 'BPM 흐름 끊김',
    why: '바로 앞 곡과 템포 차이가 8%를 넘습니다. 섞기 어렵거나 컷으로 넘겨야 합니다.',
    severity: 'warn',
    scored: false,
    playlistOnly: true,
  },
  duplicate: {
    id: 'duplicate',
    label: '중복',
    why: '같은 곡이 여러 파일로 있습니다. 큐와 재생 기록이 나뉘고, 검색할 때 헷갈립니다.',
    severity: 'tidy',
    scored: false,
  },
  metadata: {
    id: 'metadata',
    label: '정보 부족',
    why: '아티스트·장르가 없거나 제목이 파일 이름 같으면 검색과 정리가 어렵습니다.',
    severity: 'tidy',
    scored: false,
  },
  forgotten: {
    id: 'forgotten',
    label: '잊힌 곡',
    why: '좋다고 표시해 두고(핫큐 3개 이상 또는 별 4개 이상) 거의 안 튼 곡입니다. 다시 들어 보세요.',
    severity: 'tip',
    scored: false,
  },
};

/** 화면에 보여줄 순서 */
export const CHECK_ORDER: CheckId[] = [
  'noBpm',
  'lowBitrate',
  'suspect320',
  'bpmOctave',
  'noKey',
  'noCues',
  'noBeatgrid',
  'bpmFlow',
  'duplicate',
  'metadata',
  'forgotten',
];

export const LOSSY = new Set(['mp3', 'm4a', 'aac', 'ogg', 'opus', 'wma']);
const LOSSLESS = new Set(['wav', 'aiff', 'aif', 'flac', 'alac']);

/** m4a는 AAC일 수도 ALAC일 수도 있다. 비트레이트가 700 이상이면 무손실(ALAC)로 본다. */
export function isLossless(t: Track): boolean {
  if (!t.fileType) return false;
  if (LOSSLESS.has(t.fileType)) return true;
  return t.fileType === 'm4a' && (t.bitrateKbps ?? 0) >= 700;
}

function isLossy(t: Track): boolean {
  return !!t.fileType && LOSSY.has(t.fileType) && !isLossless(t);
}

export const hotCount = (t: Track) => t.cues.filter((c) => c.hotcue !== null).length;
const fmtBpm = (b: number) => (Math.round(b * 10) / 10).toString();

// ---------- 1. 낮은 비트레이트 ----------
export function checkLowBitrate(tracks: Track[]): Issue[] {
  const out: Issue[] = [];
  for (const t of tracks) {
    const br = t.bitrateKbps;
    if (!br || !isLossy(t) || br >= 320) continue;
    out.push({
      check: 'lowBitrate',
      trackId: t.id,
      severity: br < 256 ? 'critical' : 'warn',
      detail: `${Math.round(br)}kbps ${t.fileType!.toUpperCase()}`,
    });
  }
  return out;
}

// ---------- 2. 의심스러운 320 ----------
/** 파일 크기와 길이로 역산한 비트레이트(kbps). 앨범아트·태그가 크면 실제보다 조금 높게 나온다. */
export function sizeBitrate(t: Track): number | undefined {
  if (!t.fileSizeBytes || !t.durationSec) return undefined;
  return (t.fileSizeBytes * 8) / t.durationSec / 1000;
}

export function checkSuspect320(tracks: Track[]): Issue[] {
  const out: Issue[] = [];
  for (const t of tracks) {
    if (!isLossy(t) || !t.bitrateKbps || t.bitrateKbps < 320) continue;
    const real = sizeBitrate(t);
    if (real === undefined || real >= t.bitrateKbps * 0.8) continue;
    out.push({ check: 'suspect320', trackId: t.id, severity: 'warn', detail: `태그 ${Math.round(t.bitrateKbps)} · 크기로 계산 ${Math.round(real)}kbps` });
  }
  return out;
}

// ---------- 3·4. 키 없음, BPM 없음 ----------
export function checkNoKey(tracks: Track[]): Issue[] {
  return tracks.filter((t) => !t.camelot).map((t) => ({ check: 'noKey', trackId: t.id, severity: 'warn', detail: t.keyRaw ? `읽을 수 없는 키 "${t.keyRaw}"` : '키 없음' }));
}

export function checkNoBpm(tracks: Track[]): Issue[] {
  return tracks.filter((t) => !t.bpm).map((t) => ({ check: 'noBpm', trackId: t.id, severity: 'critical', detail: 'BPM 없음' }));
}

// ---------- 5. BPM 두 배/절반 ----------
export function checkBpmOctave(tracks: Track[], ctx: Pick<CheckContext, 'libraryBpmMedian'>): Issue[] {
  const out: Issue[] = [];
  const median = ctx.libraryBpmMedian;
  for (const t of tracks) {
    const bpm = t.bpm;
    if (!bpm) continue;
    const fam = genreFamily(t.genre);
    if (fam?.slow) continue;
    let fixed: number | undefined;
    if (fam) {
      if (inBpmRange(bpm, fam)) continue;
      if (inBpmRange(bpm * 2, fam)) fixed = bpm * 2;
      else if (inBpmRange(bpm / 2, fam)) fixed = bpm / 2;
    } else if (median) {
      // 장르로 판단할 수 없으면 라이브러리 중앙값 ±8 안으로 들어올 때만
      if (Math.abs(bpm - median) <= 8) continue;
      if (Math.abs(bpm * 2 - median) <= 8) fixed = bpm * 2;
      else if (Math.abs(bpm / 2 - median) <= 8) fixed = bpm / 2;
    }
    if (fixed === undefined) continue;
    out.push({
      check: 'bpmOctave',
      trackId: t.id,
      severity: 'warn',
      detail: `${fmtBpm(bpm)} → ${fmtBpm(fixed)} BPM?${fam ? ` (${fam.label} ${fam.bpm[0]}~${fam.bpm[1]})` : ' (라이브러리 평균 기준)'}`,
    });
  }
  return out;
}

// ---------- 6. 중복 ----------
const GENERIC_MIX = /^(original|extended|club|main|album|full|12"?|12 inch)?\s*(mix|version|edit)?$/;

function normText(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[‘’']/g, '')
    .replace(/&/g, ' and ');
}

/** 제목에서 "(Original Mix)" 같은 기본 버전 표기와 "feat. X"를 뺀다. 리믹스 이름은 남긴다. */
function cleanTitle(title: string): string {
  let s = normText(title);
  s = s.replace(/[([]([^)\]]*)[)\]]/g, (m, inner: string) => (GENERIC_MIX.test(inner.trim()) || /^(feat|ft|featuring)\b/.test(inner.trim()) ? ' ' : m));
  s = s.replace(/\s-\s(original|extended|club)\s(mix|version)\s*$/, ' ');
  s = s.replace(/\b(feat|ft|featuring)\b\.?.*$/, ' ');
  return s.replace(/[^\p{L}\p{N}]+/gu, '');
}

/** 아티스트: feat. 뒤는 빼고, 여러 명이면 순서와 상관없이 같게 */
function cleanArtist(artist: string): string {
  const s = normText(artist).replace(/\b(feat|ft|featuring)\b\.?.*$/, '');
  return s
    .split(/\s*(?:,|\band\b|\bx\b|\bvs\.?\b|;|\/)\s*/)
    .map((p) => p.replace(/[^\p{L}\p{N}]+/gu, ''))
    .filter(Boolean)
    .sort()
    .join('+');
}

function cleanMix(mix: string | undefined): string {
  const m = normText(mix ?? '').trim();
  return !m || GENERIC_MIX.test(m) ? '' : m.replace(/[^\p{L}\p{N}]+/gu, '');
}

/** 같은 곡인지 비교하는 키. 아티스트나 제목이 비면 undefined(비교하지 않음). */
export function duplicateKey(t: Pick<Track, 'artist' | 'title' | 'mix'>): string | undefined {
  const a = cleanArtist(t.artist);
  const ti = cleanTitle(t.title);
  if (!a || !ti) return undefined;
  return `${a}|${ti}|${cleanMix(t.mix)}`;
}

/** 중복 중 남길 파일: 무손실 → 비트레이트 → 핫큐 수 → 재생 수 순 */
export function keepRank(t: Track): number[] {
  return [isLossless(t) ? 1 : 0, t.bitrateKbps ?? 0, hotCount(t), t.playCount ?? 0];
}

function better(a: Track, b: Track): boolean {
  const ra = keepRank(a);
  const rb = keepRank(b);
  for (let i = 0; i < ra.length; i++) if (ra[i] !== rb[i]) return ra[i] > rb[i];
  return false;
}

export interface DuplicateGroup {
  key: string;
  keepId: string;
  /** 남길 곡을 포함한 전체(남길 곡이 맨 앞) */
  trackIds: string[];
}

export function findDuplicates(tracks: Track[]): DuplicateGroup[] {
  const groups = new Map<string, Track[]>();
  for (const t of tracks) {
    const k = duplicateKey(t);
    if (!k) continue;
    const g = groups.get(k);
    if (g) g.push(t);
    else groups.set(k, [t]);
  }
  const out: DuplicateGroup[] = [];
  for (const [key, list] of groups) {
    if (list.length < 2) continue;
    let keep = list[0];
    for (const t of list) if (better(t, keep)) keep = t;
    out.push({ key, keepId: keep.id, trackIds: [keep.id, ...list.filter((t) => t !== keep).map((t) => t.id)] });
  }
  return out;
}

export function checkDuplicates(tracks: Track[]): Issue[] {
  const byId = new Map(tracks.map((t) => [t.id, t]));
  const out: Issue[] = [];
  for (const g of findDuplicates(tracks)) {
    for (const id of g.trackIds) {
      const t = byId.get(id)!;
      const keep = id === g.keepId;
      const what = [t.fileType?.toUpperCase(), t.bitrateKbps ? `${Math.round(t.bitrateKbps)}kbps` : undefined, `핫큐 ${hotCount(t)}`, `재생 ${t.playCount ?? 0}`]
        .filter(Boolean)
        .join(' · ');
      out.push({ check: 'duplicate', trackId: id, severity: 'tidy', detail: `${keep ? '남길 파일' : '지울 후보'} · ${what}`, group: g.key, keep });
    }
  }
  return out;
}

// ---------- 7. 핫큐 없음(플레이리스트만) ----------
export function checkNoCues(tracks: Track[]): Issue[] {
  return tracks.filter((t) => hotCount(t) === 0).map((t) => ({ check: 'noCues', trackId: t.id, severity: 'warn', detail: t.cues.length ? `메모리 큐 ${t.cues.length}개만 있음` : '큐 없음' }));
}

// ---------- 8. 정보 부족 ----------
/** "Track 07", "audio_01", "01 - song", "x.mp3", "my_song_final" 같은 제목. "99 Problems"나 "22"는 제목으로 본다. */
const FILE_LIKE_TITLE = /^(track|audio|untitled|unknown|new recording|rec|recording)[\s_-]*\d*$|\.(mp3|wav|aiff?|flac|m4a)$|^[\w-]*_[\w-]*_[\w-]*$|^\d{1,3}\s*[._-]\s*\S/i;

export function checkMetadata(tracks: Track[]): Issue[] {
  const out: Issue[] = [];
  for (const t of tracks) {
    const miss: string[] = [];
    if (!t.artist.trim()) miss.push('아티스트 없음');
    if (FILE_LIKE_TITLE.test(t.title.trim())) miss.push(`제목이 파일 이름 같음("${t.title}")`);
    if (!t.genre?.trim()) miss.push('장르 없음');
    if (miss.length) out.push({ check: 'metadata', trackId: t.id, severity: 'tidy', detail: miss.join(' · ') });
  }
  return out;
}

// ---------- 9. 비트그리드 없음 ----------
/** 비트그리드를 라이브러리 파일에 내보내는 앱 */
const GRID_PLATFORMS = new Set<Platform>(['rekordbox', 'traktor']);

export function checkNoBeatgrid(tracks: Track[], ctx: Pick<CheckContext, 'platform'>): Issue[] {
  if (!GRID_PLATFORMS.has(ctx.platform)) return [];
  return tracks.filter((t) => t.beatgrid.length === 0).map((t) => ({ check: 'noBeatgrid', trackId: t.id, severity: 'warn', detail: '분석 안 됨' }));
}

// ---------- 10. 잊힌 곡 ----------
const SIX_MONTHS_MS = 182 * 24 * 3600 * 1000;

export function checkForgotten(tracks: Track[], ctx: Pick<CheckContext, 'now' | 'hasPlayCounts'>): Issue[] {
  if (!ctx.hasPlayCounts) return [];
  const cutoff = ctx.now.getTime() - SIX_MONTHS_MS;
  const out: Issue[] = [];
  for (const t of tracks) {
    const hot = hotCount(t);
    const loved = hot >= 3 || (t.rating ?? 0) >= 4;
    if (!loved || (t.playCount ?? 0) > 1 || !t.dateAdded) continue;
    if (Date.parse(t.dateAdded) > cutoff) continue;
    const why = [t.rating && t.rating >= 4 ? `별 ${t.rating}개` : undefined, hot >= 3 ? `핫큐 ${hot}개` : undefined].filter(Boolean).join(' · ');
    out.push({ check: 'forgotten', trackId: t.id, severity: 'tip', detail: `${why} · 재생 ${t.playCount ?? 0}회 · ${t.dateAdded} 추가` });
  }
  return out;
}

// ---------- 플레이리스트: BPM 흐름 ----------
export function checkBpmFlow(ordered: Track[]): Issue[] {
  const out: Issue[] = [];
  for (let i = 1; i < ordered.length; i++) {
    const a = ordered[i - 1];
    const b = ordered[i];
    if (!a.bpm || !b.bpm) continue;
    const fit = tempoFit(b.bpm, a.bpm);
    if (Math.abs(fit.diffPct) <= 8) continue;
    out.push({
      check: 'bpmFlow',
      trackId: b.id,
      severity: 'warn',
      detail: `${i}→${i + 1}번: ${fmtBpm(a.bpm)} → ${fmtBpm(b.bpm)} BPM (${fit.diffPct > 0 ? '+' : '−'}${Math.abs(fit.diffPct).toFixed(1)}%)`,
    });
  }
  return out;
}

// ---------- 전체 실행 ----------
export function median(values: number[]): number | undefined {
  if (!values.length) return undefined;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

/**
 * 곡 목록 전체를 점검한다. 플레이리스트 점검이면 순서대로 넘기고(BPM 흐름), 같은 곡이 두 번 있어도 된다.
 * 다른 점검은 곡마다 한 번만 한다.
 */
export function runChecks(list: Track[], ctx: CheckContext): Issue[] {
  const seen = new Set<string>();
  const unique = list.filter((t) => !seen.has(t.id) && seen.add(t.id));
  const issues: Issue[] = [
    ...checkNoBpm(unique),
    ...checkLowBitrate(unique),
    ...checkSuspect320(unique),
    ...checkBpmOctave(unique, ctx),
    ...checkNoKey(unique),
    ...checkNoBeatgrid(unique, ctx),
    ...checkDuplicates(unique),
    ...checkMetadata(unique),
    ...checkForgotten(unique, ctx),
  ];
  if (ctx.scope === 'playlist') issues.push(...checkNoCues(unique), ...checkBpmFlow(list));
  return issues;
}

/** "고쳤음" 표시에 쓰는 이슈 키 */
export const issueKey = (i: Pick<Issue, 'check' | 'trackId'>) => `${i.check}:${i.trackId}`;
