/**
 * "다음에 뭘 틀까" 추천. 지금 곡(또는 키)과 덱 BPM을 기준으로 라이브러리 곡에 점수를 매긴다. 낮을수록 좋다.
 *
 * 정렬은 묶음(tier) 먼저, 그 안에서 점수:
 *   tier 0 = 플로어 상태에 맞는 이동 + 피치 범위 안 (플로어 상태를 골랐을 때만)
 *   tier 1 = 나머지 피치 범위 안
 *   tier 2 = 피치 범위 밖
 *
 * score = 키 이동 비용(키 락이 꺼져 있으면 실효 키 기준. 플로어에 맞는 이동은 우선순위대로 0 / 1.5 / 3)
 *       + 1.0 × |BPM 차이 %|          (반/두 배 템포는 맞는 비율로)
 *       + 0.4 × |에너지 변화 − 원하는 방향|
 *       − min(2, 0.15 × 재생 수) − 0.25 × 별점
 */
import type { Track } from '../library/types';
import { effectiveKey, MOVES, relation, tempoFit, type EffectiveKey, type MoveId, type MoveInfo } from './camelot';
import type { Energy } from './energy';

export type Mood = 'empty' | 'few' | 'losing' | 'packed' | 'calm';

export const MOODS: { id: Mood; label: string; hint: string; prefer: MoveId[]; energy: number }[] = [
  { id: 'empty', label: '텅 빔', hint: '아직 잃을 사람이 없어요. 장↔단이나 대각선으로 색을 바꿔 보세요.', prefer: ['mode', 'diagonal'], energy: 1 },
  { id: 'few', label: '조금 춤춤', hint: '살짝 들어 올리세요. +1이나 장조로.', prefer: ['up1', 'mode'], energy: 1 },
  { id: 'losing', label: '빠지는 중', hint: '확실히 바꾸세요. +2가 안전하고, +7이 큰 한 방. 그래도 안 되면 반대편으로 컷.', prefer: ['up2', 'up7', 'opposite'], energy: 2 },
  { id: 'packed', label: '꽉 참', hint: '잘 되고 있으니 그대로. 같은 키나 +1.', prefer: ['same', 'up1'], energy: 0 },
  { id: 'calm', label: '내려가기', hint: '부드럽게 내리세요. −1이나 −2.', prefer: ['down1', 'down2'], energy: -2 },
];

export interface Current {
  /** 지금 키(카멜롯) */
  key: string;
  /** 지금 곡. 키만 고른 경우엔 없음 */
  track?: Track;
  /** 덱의 지금 BPM. 없으면 BPM은 점수에 넣지 않는다 */
  deckBpm?: number;
}

export interface RecommendOptions {
  /** 피치 범위(±%) */
  pitchRange: number;
  keyLock: boolean;
  mood?: Mood;
  limit?: number;
}

export interface Ranked {
  track: Track;
  /** 0 = 플로어 상태에 맞음, 1 = 범위 안, 2 = 피치 범위 밖 */
  tier: 0 | 1 | 2;
  score: number;
  move: MoveInfo;
  /** 키 락이 꺼져 있을 때 이 곡이 덱 BPM에서 들리는 키 */
  heard?: EffectiveKey;
  bpm?: { ratio: 0.5 | 1 | 2; diffPct: number; inRange: boolean };
  energyDelta?: number;
  energy?: Energy;
}

export interface RecommendResult {
  items: Ranked[];
  /** 지금 곡이 덱 BPM에서 들리는 키(키 락 꺼짐 + 곡 선택 시) */
  currentHeard?: EffectiveKey;
  considered: number;
  missingKey: number;
  missingBpm: number;
}

const songKeyCache = new WeakMap<object, string>();

/** 같은 곡의 다른 파일을 걸러내기 위한 정규화(트랙 객체별로 캐시) */
export function songKey(t: Pick<Track, 'artist' | 'title'>): string {
  let k = songKeyCache.get(t);
  if (k === undefined) {
    k = normalizeSong(t);
    songKeyCache.set(t, k);
  }
  return k;
}

function normalizeSong(t: Pick<Track, 'artist' | 'title'>): string {
  return `${t.artist}|${t.title}`
    .toLowerCase()
    .replace(/\((original|extended|club|radio)?\s*(mix|edit|version)\)/g, '')
    .replace(/\b(feat|ft)\.?\s+[^|()]+/g, '')
    .replace(/[^\p{L}\p{N}|]+/gu, '');
}

/** 플로어 상태의 추천 이동끼리 순서 간격. BPM 차이 1.5%와 같다(예: "빠지는 중"이면 +2 → +7 → 반대편 순). */
const PREFER_STEP = 1.5;

function moveCost(move: MoveInfo, mood: Mood | undefined): number {
  if (!mood) return move.cost;
  const i = MOODS.find((m) => m.id === mood)!.prefer.indexOf(move.id);
  return i >= 0 ? PREFER_STEP * i : move.cost;
}

function isPreferred(move: MoveInfo, mood: Mood | undefined): boolean {
  return !!mood && MOODS.find((m) => m.id === mood)!.prefer.includes(move.id);
}

export function recommendNext(current: Current, pool: Track[], energies: Map<string, Energy> | undefined, opts: RecommendOptions): RecommendResult {
  const { pitchRange, keyLock, mood, limit = 60 } = opts;
  const deck = current.deckBpm && current.deckBpm > 0 ? current.deckBpm : undefined;

  // 지금 곡이 덱 BPM으로 돌고 있으면(키 락 꺼짐) 들리는 키도 바뀐다.
  let currentHeard: EffectiveKey | undefined;
  let fromKey = current.key;
  if (!keyLock && deck && current.track?.bpm && current.track.camelot) {
    const fit = tempoFit(current.track.bpm, deck);
    currentHeard = effectiveKey(current.track.camelot, fit.playedBpm, deck);
    fromKey = currentHeard.key;
  }

  const curEnergy = current.track ? energies?.get(current.track.id)?.value : undefined;
  const wantE = mood ? MOODS.find((m) => m.id === mood)!.energy : 0;
  const curSong = current.track ? songKey(current.track) : undefined;

  let missingKey = 0;
  let missingBpm = 0;
  let considered = 0;
  const out: Ranked[] = [];

  for (const t of pool) {
    if (!t.camelot) {
      missingKey++;
      continue;
    }
    if (deck && !t.bpm) {
      missingBpm++;
      continue;
    }
    if (current.track && (t.id === current.track.id || songKey(t) === curSong)) continue;
    considered++;

    let heard: EffectiveKey | undefined;
    let bpm: Ranked['bpm'];
    let score = 0;
    let candKey = t.camelot;

    if (deck && t.bpm) {
      const fit = tempoFit(t.bpm, deck);
      const inRange = Math.abs(fit.diffPct) <= pitchRange + 1e-9;
      bpm = { ratio: fit.ratio, diffPct: fit.diffPct, inRange };
      score += Math.abs(fit.diffPct);
      if (!keyLock) {
        heard = effectiveKey(t.camelot, fit.playedBpm, deck);
        candKey = heard.key;
      }
    }

    // 경계(±0.5반음 근처)면 두 키 중 나쁜 쪽으로 본다: 안전하게.
    let move = relation(fromKey, candKey) ?? MOVES.clash;
    let cost = moveCost(move, mood);
    const froms = currentHeard?.alt ? [fromKey, currentHeard.alt] : [fromKey];
    const tos = heard?.alt ? [candKey, heard.alt] : [candKey];
    for (const a of froms) {
      for (const b of tos) {
        const m2 = relation(a, b) ?? MOVES.clash;
        const c2 = moveCost(m2, mood);
        if (c2 > cost) {
          cost = c2;
          move = m2;
        }
      }
    }
    score += cost;

    const e = energies?.get(t.id);
    let energyDelta: number | undefined;
    if (e && curEnergy !== undefined) {
      energyDelta = e.value - curEnergy;
      score += 0.4 * Math.abs(energyDelta - wantE);
    }
    score -= Math.min(2, 0.15 * (t.playCount ?? 0)) + 0.25 * (t.rating ?? 0);

    const tier = bpm && !bpm.inRange ? 2 : isPreferred(move, mood) ? 0 : 1;
    out.push({ track: t, tier, score, move, heard, bpm, energyDelta, energy: e });
  }

  out.sort((a, b) => a.tier - b.tier || a.score - b.score || (b.track.playCount ?? 0) - (a.track.playCount ?? 0));

  // 같은 곡의 다른 파일은 하나만 남긴다.
  const seen = new Set<string>();
  const items: Ranked[] = [];
  for (const r of out) {
    const s = songKey(r.track);
    if (seen.has(s)) continue;
    seen.add(s);
    items.push(r);
    if (items.length >= limit) break;
  }
  return { items, currentHeard, considered, missingKey, missingBpm };
}
