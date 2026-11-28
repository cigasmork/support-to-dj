/**
 * 중복 곡 합치기: 지울 후보에만 있는 핫큐·메모리 큐·비트그리드·태그를 남길 파일로 옮긴다.
 * 결과는 Rekordbox XML로 내보내서 DJ 앱에서 가져온다(원본 파일과 라이브러리는 건드리지 않는다).
 *
 * 큐는 "같은 편집본"끼리만 옮긴다. 중복 판정은 Original/Extended를 같은 곡으로 보지만 길이가 다르면
 * 큐 위치가 맞지 않기 때문이다. 같은 편집본이라도 파일마다(MP3 인코더 지연 등) 시작점이 조금 다를 수 있어서
 * 두 파일의 비트그리드 시작점 차이만큼 밀어서 옮긴다.
 */
import { toRekordboxXml } from '../export';
import type { BeatgridMarker, Cue, Platform, Track } from '../library/types';
import { findDuplicates, hotCount } from './checks';

/** 같은 편집본으로 보는 길이 차이(초) */
export const SAME_EDIT_SEC = 1.5;
/** 이보다 크게 밀어야 하면 "확인 필요"로 표시(초) */
const SHIFT_WARN_SEC = 0.15;
/** 이 간격 안에 이미 큐가 있으면 같은 큐로 본다(초) */
const SAME_CUE_SEC = 0.05;

export type Alignment = 'grid' | 'none';

export interface CueTransfer {
  fromId: string;
  /** 옮길 때 더한 시간(초). 남길 파일 기준 위치 = 원래 위치 + offsetSec */
  offsetSec: number;
  alignment: Alignment;
  /** 밀어야 하는 양이 커서 DJ 앱에서 확인이 필요함 */
  uncertain: boolean;
  hotcues: number;
  memory: number;
  /** 빈 슬롯이 없어 못 옮긴 핫큐 */
  slotTaken: number;
}

export interface MergePlan {
  keepId: string;
  donorIds: string[];
  merged: Track;
  cue?: CueTransfer;
  grid?: { fromId: string };
  /** 채운 태그 이름(한글) */
  tags: string[];
  plays?: { from: number; to: number };
  /** 큐를 옮기지 않은 후보와 이유 */
  skipped: { id: string; reason: string }[];
  /** 바뀐 게 있나 */
  changed: boolean;
}

const sameEdit = (a: Track, b: Track) =>
  a.durationSec !== undefined && b.durationSec !== undefined && Math.abs(a.durationSec - b.durationSec) <= SAME_EDIT_SEC;

/** 두 파일의 시작점 차이(초). 비트그리드가 둘 다 있고 BPM이 같을 때만 계산한다. */
export function gridOffset(keep: Track, donor: Track): { offsetSec: number; alignment: Alignment } {
  const k = keep.beatgrid[0];
  const d = donor.beatgrid[0];
  if (!k || !d || Math.abs(k.bpm - d.bpm) > 0.05) return { offsetSec: 0, alignment: 'none' };
  const beat = 60 / k.bpm;
  let off = k.startSec - d.startSec;
  // 격자가 서로 다른 박에 걸려 있으면 가장 가까운 박으로 맞춘다
  if (Math.abs(off) > beat / 2) off -= Math.round(off / beat) * beat;
  return { offsetSec: Math.round(off * 1000) / 1000, alignment: 'grid' };
}

const TAGS: [keyof Track, string][] = [
  ['genre', '장르'],
  ['label', '레이블'],
  ['album', '앨범'],
  ['year', '연도'],
  ['remixer', '리믹서'],
  ['composer', '작곡가'],
  ['grouping', '그룹'],
  ['comment', '코멘트'],
  ['energy', '에너지'],
  ['bpm', 'BPM'],
];

const empty = (v: unknown) => v === undefined || v === null || v === '' || v === 0;

export function planMerge(keep: Track, donors: Track[]): MergePlan {
  const merged: Track = { ...keep, cues: [...keep.cues], beatgrid: [...keep.beatgrid] };
  const skipped: MergePlan['skipped'] = [];
  const tags: string[] = [];

  // ── 큐: 같은 편집본 중 핫큐가 가장 많은 파일 하나에서 ──
  const same: Track[] = [];
  for (const d of donors) {
    if (!d.cues.length && !d.beatgrid.length) continue;
    if (keep.durationSec === undefined || d.durationSec === undefined) skipped.push({ id: d.id, reason: '길이를 몰라 같은 편집본인지 알 수 없음' });
    else if (!sameEdit(keep, d)) skipped.push({ id: d.id, reason: `길이가 달라(${fmt(d.durationSec)} ↔ ${fmt(keep.durationSec)}) 다른 편집본` });
    else same.push(d);
  }
  same.sort((a, b) => hotCount(b) - hotCount(a) || b.cues.length - a.cues.length);

  let cue: CueTransfer | undefined;
  const src = same.find((d) => d.cues.length);
  if (src) {
    const { offsetSec, alignment } = gridOffset(keep, src);
    const usedSlots = new Set(merged.cues.filter((c) => c.hotcue !== null).map((c) => c.hotcue));
    const end = keep.durationSec ?? Infinity;
    let hot = 0;
    let mem = 0;
    let taken = 0;
    for (const c of src.cues) {
      const moved: Cue = { ...c, startSec: round3(c.startSec + offsetSec), endSec: c.endSec !== undefined ? round3(c.endSec + offsetSec) : undefined };
      if (moved.endSec === undefined) delete moved.endSec;
      if (moved.startSec < 0 || moved.startSec > end) continue;
      if (c.hotcue !== null) {
        if (usedSlots.has(c.hotcue)) {
          // 남길 파일의 큐가 우선. 같은 자리에 같은 큐면 조용히 넘어간다
          if (!merged.cues.some((x) => x.hotcue === c.hotcue && Math.abs(x.startSec - moved.startSec) <= SAME_CUE_SEC)) taken++;
          continue;
        }
        usedSlots.add(c.hotcue);
        merged.cues.push(moved);
        hot++;
      } else {
        if (merged.cues.some((x) => Math.abs(x.startSec - moved.startSec) <= SAME_CUE_SEC)) continue;
        merged.cues.push(moved);
        mem++;
      }
    }
    if (hot || mem || taken) {
      cue = { fromId: src.id, offsetSec, alignment, uncertain: alignment === 'none' ? true : Math.abs(offsetSec) > SHIFT_WARN_SEC, hotcues: hot, memory: mem, slotTaken: taken };
    }
    merged.cues.sort((a, b) => a.startSec - b.startSec);
  }
  for (const d of same) if (d !== src && d.cues.length) skipped.push({ id: d.id, reason: '큐가 더 많은 다른 파일에서 옮김' });

  // ── 비트그리드: 남길 파일에 없을 때만 ──
  let grid: MergePlan['grid'];
  if (!keep.beatgrid.length) {
    const g = same.find((d) => d.beatgrid.length);
    if (g) {
      // 남길 파일에 격자가 없으니 시작점 차이를 잴 수 없다. 그대로 옮기고 확인을 권한다.
      merged.beatgrid = g.beatgrid.map((m): BeatgridMarker => ({ ...m }));
      grid = { fromId: g.id };
    }
  }

  // ── 태그: 남길 파일에 비어 있는 칸만 채운다 ──
  const all = [...donors].sort((a, b) => (b.playCount ?? 0) - (a.playCount ?? 0));
  for (const [k, label] of TAGS) {
    if (!empty(merged[k])) continue;
    const v = all.find((d) => !empty(d[k]))?.[k];
    if (v !== undefined) {
      (merged as unknown as Record<string, unknown>)[k] = v;
      tags.push(label);
    }
  }
  if (!merged.camelot) {
    const d = all.find((x) => x.camelot);
    if (d) {
      merged.camelot = d.camelot;
      merged.keyRaw = d.keyRaw ?? d.camelot;
      tags.push('키');
    }
  }
  const bestRating = Math.max(keep.rating ?? 0, ...donors.map((d) => d.rating ?? 0));
  if (bestRating > (keep.rating ?? 0)) {
    merged.rating = bestRating;
    tags.push('별점');
  }
  const earliest = [keep.dateAdded, ...donors.map((d) => d.dateAdded)].filter(Boolean).sort()[0];
  if (earliest && earliest !== keep.dateAdded) {
    merged.dateAdded = earliest;
    tags.push('추가한 날');
  }
  const latest = [keep.lastPlayed, ...donors.map((d) => d.lastPlayed)].filter(Boolean).sort().at(-1);
  if (latest && latest !== keep.lastPlayed) merged.lastPlayed = latest;

  // ── 재생 수: 합친다(같은 곡을 여러 파일로 나눠 튼 기록) ──
  let plays: MergePlan['plays'];
  const sum = (keep.playCount ?? 0) + donors.reduce((s, d) => s + (d.playCount ?? 0), 0);
  if (sum !== (keep.playCount ?? 0)) {
    plays = { from: keep.playCount ?? 0, to: sum };
    merged.playCount = sum;
  }

  return {
    keepId: keep.id,
    donorIds: donors.map((d) => d.id),
    merged,
    cue,
    grid,
    tags,
    plays,
    skipped,
    changed: !!(cue?.hotcues || cue?.memory || grid || tags.length || plays),
  };
}

/** 라이브러리의 모든 중복 묶음에 대한 합치기 계획 */
export function planAllMerges(tracks: Track[]): MergePlan[] {
  const byId = new Map(tracks.map((t) => [t.id, t]));
  return findDuplicates(tracks).map((g) => {
    const keep = byId.get(g.keepId)!;
    const donors = g.trackIds.filter((id) => id !== g.keepId).map((id) => byId.get(id)!);
    return planMerge(keep, donors);
  });
}

export interface PlanLine {
  text: string;
  /** ok: 옮김, warn: 옮겼지만 DJ 앱에서 확인, skip: 옮기지 않음 */
  tone: 'ok' | 'warn' | 'skip';
}

/** 한 줄씩 요약(화면용) */
export function describePlan(p: MergePlan, byId: Map<string, Track>): PlanLine[] {
  const out: PlanLine[] = [];
  const name = (id: string) => {
    const t = byId.get(id);
    return t ? [t.fileType?.toUpperCase(), t.bitrateKbps ? `${Math.round(t.bitrateKbps)}kbps` : undefined].filter(Boolean).join(' ') || '다른 파일' : '다른 파일';
  };
  if (p.cue) {
    const parts = [p.cue.hotcues ? `핫큐 ${p.cue.hotcues}개` : '', p.cue.memory ? `메모리 큐 ${p.cue.memory}개` : ''].filter(Boolean).join(', ');
    if (parts) {
      const shift = p.cue.alignment === 'grid' ? (p.cue.offsetSec ? ` · ${p.cue.offsetSec > 0 ? '+' : ''}${Math.round(p.cue.offsetSec * 1000)}ms 보정` : ' · 격자 일치') : ' · 격자가 없어 위치 그대로';
      out.push({ text: `${parts} ← ${name(p.cue.fromId)}${shift}${p.cue.uncertain ? ' (DJ 앱에서 확인)' : ''}`, tone: p.cue.uncertain ? 'warn' : 'ok' });
    }
    if (p.cue.slotTaken) out.push({ text: `핫큐 ${p.cue.slotTaken}개는 같은 슬롯이 이미 있어 남길 파일 것을 유지`, tone: 'skip' });
  }
  if (p.grid) out.push({ text: `비트그리드 ← ${name(p.grid.fromId)} (DJ 앱에서 확인)`, tone: 'warn' });
  if (p.tags.length) out.push({ text: `태그 채움: ${p.tags.join(', ')}`, tone: 'ok' });
  if (p.plays) out.push({ text: `재생 수 ${p.plays.from} → ${p.plays.to}회(합침)`, tone: 'ok' });
  for (const s of p.skipped) if (!s.reason.startsWith('큐가 더 많은')) out.push({ text: `${name(s.id)}: ${s.reason} · 큐는 안 옮김`, tone: 'skip' });
  return out;
}

/**
 * 합친 결과를 Rekordbox XML로. "남길 파일(합침)"과 "지울 후보" 두 플레이리스트를 만든다.
 * Rekordbox에서 남길 파일 플레이리스트를 컬렉션으로 가져오면 같은 경로의 곡 정보가 갱신된다.
 */
export function mergeExport(plans: MergePlan[], tracks: Track[] | Map<string, Track>, scopeName: string) {
  const byId = new Map(tracks instanceof Map ? tracks : tracks.map((t) => [t.id, t]));
  for (const p of plans) byId.set(p.keepId, p.merged);
  const keep = plans.filter((p) => p.changed).map((p) => p.keepId);
  const del = plans.flatMap((p) => p.donorIds);
  return {
    playlists: [
      { name: `${scopeName} · 남길 파일 (큐·태그 합침)`, trackIds: keep },
      { name: `${scopeName} · 지울 후보`, trackIds: del },
    ],
    tracks: byId,
  };
}

export function mergesToRekordboxXml(plans: MergePlan[], tracks: Track[], sourcePlatform: Platform, scopeName: string) {
  const { playlists, tracks: byId } = mergeExport(plans, tracks, scopeName);
  return toRekordboxXml(playlists, byId, { sourcePlatform, folder: 'Gig check' });
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;
function fmt(sec: number): string {
  const s = Math.round(sec);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
