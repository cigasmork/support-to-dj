/**
 * 셋 자동 구성. 에너지 곡선을 따라 위치마다 목표 BPM·에너지를 정하고,
 * 키 이동과 템포 점프 비용까지 더한 총비용이 가장 작은 곡 순서를 빔 서치로 찾는다.
 *
 * 위치 i의 비용(낮을수록 좋음):
 *   1.1 × |BPM − 목표 BPM|  +  0.9 × |에너지 − 목표 에너지|            ← 위치 비용(앞 곡과 무관)
 *   − min(1.5, 0.1 × 재생 수) − 0.2 × 별점  +  무작위값 0~2(시드 고정, "다시 뽑기"용)
 *   + 키 이동 비용(앞 곡 → 이 곡, Key wheel과 같은 표)                  ← 연결 비용
 *   + 템포 점프 6% 초과면 +6 (반/두 배는 괜찮음, 장르가 바뀌는 지점은 +3)
 *   + 바로 앞 곡과 같은 아티스트면 +2, 3곡 안이면 +0.7
 *
 * 탐욕법(매번 최선 하나)은 앞에서 고른 곡 때문에 뒤에서 맞는 곡이 없어지는 일이 생겨서,
 * 위치마다 가장 좋은 순서 후보 W개(빔)를 유지한다. W=1이면 탐욕법과 같다.
 */
import { MOVES, relation, tempoFit, type MoveId } from '../harmony/camelot';
import { computeEnergies, type Energy } from '../harmony/energy';
import { songKey } from '../harmony/recommend';
import { genreFamily, type FamilyId } from '../genre/families';
import type { Track } from '../library/types';
import { curveAt, type CurvePoint } from './curve';

/** 곡을 평균적으로 어디까지 트는지(셋 길이·곡 수·전환 큐 위치가 함께 쓴다) */
export const PLAY_RATIO = 0.65;

export interface BuildOptions {
  /** 셋 길이(분) */
  minutes: number;
  curve: CurvePoint[];
  seed?: number;
  /** 빔 폭. 1이면 탐욕법 */
  beamWidth?: number;
  /** 과감: 올라가는 구간에서 +2·+7·대각선, 내려가는 구간에서 −2를 거의 비용 없이 허용 */
  bold?: boolean;
  /** 직접 정한 BPM 범위. 없으면 후보 곡의 10~90 백분위 */
  bpmRange?: [number, number];
  /** 장르군 하나 = 그 장르만, 둘 이상 = 순서대로 장르 여정 */
  families?: FamilyId[];
  /** 이 곡들 안에서만 고른다(플레이리스트) */
  poolIds?: string[];
  /** 위치 → 고정 곡 ID. -1은 마지막 자리 */
  locked?: Record<number, string>;
  excluded?: Iterable<string>;
  /** 곡을 끝까지 틀지 않는 비율. 곡 수 = 셋 길이 ÷ (곡 길이 중앙값 × 이 값) */
  playRatio?: number;
  energies?: Map<string, Energy>;
  /** 위치마다 미리 추릴 후보 수 */
  candidatesPerSlot?: number;
}

export interface SetSlot {
  track: Track;
  energy: Energy;
  /** 이 자리의 목표(에너지는 1~10 척도) */
  target: { bpm: number; energy: number; curve: number };
  segment: number;
  locked: boolean;
  /** 이 자리에서 더해진 비용(위치 + 앞 곡과의 연결) */
  cost: number;
}

export interface SetResult {
  slots: SetSlot[];
  /** 목표 곡 수 */
  n: number;
  totalCost: number;
  /** 예상 길이(초): 곡 길이 × 재생 비율의 합 */
  totalSec: number;
  avgTrackSec: number;
  bpmRanges: [number, number][];
  energyRange: [number, number];
  clashes: number;
  bigJumps: number;
  /** 목표 곡선과 실제 에너지의 평균 차이(1~10 척도) */
  energyError: number;
  estimatedEnergy: number;
  poolSize: number;
  warnings: string[];
  ms: number;
}

// noise: "다시 뽑기"가 실제로 다른 셋을 만들 만큼 크게(예시 라이브러리에서 곡의 약 절반이 바뀜),
// 하지만 키 충돌·템포 점프가 생기지 않을 만큼 작게. 0.8 / 1.5 / 2 / 3 / 4를 재 보고 2로 정함.
export const W = { bpm: 1.1, energy: 0.9, tempoJump: 6, tempoJumpBoundary: 3, sameArtist: 2, nearArtist: 0.7, noise: 2 };
const LIFT = new Set<MoveId>(['up2', 'up7', 'diagonal']);
const DROP = new Set<MoveId>(['down2']);

/** 시드·자리·곡으로 정해지는 0~1 값(빔 순서와 무관하게 늘 같음) */
function hash01(a: number, b: number, c: number): number {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (b + 0x7f4a7c15), 0xc2b2ae35) >>> 0;
  h = Math.imul(h ^ (c + 0x165667b1), 0x27d4eb2d) >>> 0;
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d) >>> 0;
  h ^= h >>> 12;
  return (h >>> 0) / 4294967296;
}

function pct(sorted: number[], p: number): number {
  if (!sorted.length) return NaN;
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(p * (sorted.length - 1))))];
}

const artistKey = (t: Track) => t.artist.trim().toLowerCase();

export function keyCost(a: Track, b: Track, rising: boolean, bold: boolean): number {
  const m = relation(a.camelot, b.camelot) ?? MOVES.clash;
  if (bold && ((rising && LIFT.has(m.id)) || (!rising && DROP.has(m.id)))) return m.cost * 0.3;
  return m.cost;
}

export function tempoJumpCost(a: Track, b: Track, boundary: boolean): number {
  if (!a.bpm || !b.bpm) return 0;
  return Math.abs(tempoFit(b.bpm, a.bpm).diffPct) > 6 ? (boundary ? W.tempoJumpBoundary : W.tempoJump) : 0;
}

/** 셋에 쓸 수 있는 곡(BPM·키 있음, 제외 안 됨, 조건에 맞음) */
export function eligiblePool(all: Track[], opts: Pick<BuildOptions, 'excluded' | 'poolIds' | 'families' | 'locked'>): Track[] {
  const excluded = new Set(opts.excluded ?? []);
  const poolIds = opts.poolIds ? new Set(opts.poolIds) : undefined;
  const lockedIds = new Set(Object.values(opts.locked ?? {}));
  const fams = opts.families ?? [];
  return all.filter((t) => {
    if (!t.bpm || !t.camelot || excluded.has(t.id)) return false;
    if (lockedIds.has(t.id)) return true;
    if (poolIds && !poolIds.has(t.id)) return false;
    if (fams.length) {
      const f = genreFamily(t.genre)?.id;
      if (!f || !fams.includes(f)) return false;
    }
    return true;
  });
}

interface Beam {
  seq: number[];
  costs: number[];
  cost: number;
  ids: Set<number>;
  songs: Set<string>;
}

export function buildSet(all: Track[], opts: BuildOptions): SetResult {
  const first = buildSetAttempt(all, opts);
  const target = opts.minutes * 60;
  if (!first.slots.length || !first.totalSec || Math.abs(first.totalSec - target) / target <= 0.1 || Object.keys(opts.locked ?? {}).length) return first;
  const count = Math.max(3, Math.min(80, Math.round(first.slots.length * target / first.totalSec)));
  if (count === first.slots.length) return first;
  const second = buildSetAttempt(all, opts, count);
  return Math.abs(second.totalSec - target) < Math.abs(first.totalSec - target) ? second : first;
}

function buildSetAttempt(all: Track[], opts: BuildOptions, countOverride?: number): SetResult {
  const t0 = performance.now();
  const seed = opts.seed ?? 1;
  const bold = !!opts.bold;
  const width = Math.max(1, opts.beamWidth ?? 12);
  const playRatio = opts.playRatio ?? PLAY_RATIO;
  const K = opts.candidatesPerSlot ?? 300;
  const energies = opts.energies ?? computeEnergies(all);
  const fams = opts.families ?? [];
  const warnings: string[] = [];

  const pool = eligiblePool(all, opts);
  const empty = (msg: string): SetResult => ({
    slots: [],
    n: 0,
    totalCost: 0,
    totalSec: 0,
    avgTrackSec: 0,
    bpmRanges: [],
    energyRange: [0, 0],
    clashes: 0,
    bigJumps: 0,
    energyError: 0,
    estimatedEnergy: 0,
    poolSize: pool.length,
    warnings: [msg],
    ms: Math.round(performance.now() - t0),
  });
  if (pool.length < 2) return empty('조건에 맞는 곡(BPM·키가 있는 곡)이 2곡보다 적어서 셋을 만들 수 없습니다.');

  const famOf = pool.map((t) => genreFamily(t.genre)?.id);
  const energyOf = pool.map((t) => energies.get(t.id) ?? { value: 5, estimated: true });
  const songOf = pool.map((t) => songKey(t));
  const artistOf = pool.map(artistKey);

  // 곡 수
  const lens = pool.map((t) => t.durationSec).filter((d): d is number => !!d && d > 60).sort((a, b) => a - b);
  const avgTrackSec = lens.length ? pct(lens, 0.5) : 360;
  let n = countOverride ?? Math.round((opts.minutes * 60) / (avgTrackSec * playRatio));
  n = Math.max(3, Math.min(80, n));
  const distinctSongs = new Set(songOf).size;
  if (n > distinctSongs) {
    warnings.push(`조건에 맞는 곡이 ${distinctSongs}곡뿐이라 ${n}곡 대신 ${distinctSongs}곡으로 만들었습니다.`);
    n = distinctSongs;
  }

  // 구간(장르 여정)
  const segCount = fams.length >= 2 ? fams.length : 1;
  const segOf = (i: number) => (segCount === 1 ? 0 : Math.min(segCount - 1, Math.floor((i / n) * segCount)));
  const bpmRanges: [number, number][] = [];
  for (let s = 0; s < segCount; s++) {
    const bpms = pool
      .filter((_, j) => segCount === 1 || famOf[j] === fams[s])
      .map((t) => t.bpm!)
      .sort((a, b) => a - b);
    let lo = opts.bpmRange?.[0] ?? pct(bpms, 0.1);
    let hi = opts.bpmRange?.[1] ?? pct(bpms, 0.9);
    if (!Number.isFinite(lo) || !Number.isFinite(hi)) {
      lo = 120;
      hi = 128;
      warnings.push(`"${fams[s]}" 장르 곡이 없어서 그 구간은 다른 장르 곡으로 채울 수 있습니다.`);
    }
    if (hi < lo + 2) hi = lo + 2;
    bpmRanges.push([lo, hi]);
  }
  const es = energyOf.map((e) => e.value).sort((a, b) => a - b);
  const eLo = pct(es, 0.1);
  const eHi = Math.max(eLo + 2, pct(es, 0.9));

  // 위치별 목표
  const xs = Array.from({ length: n }, (_, i) => (n === 1 ? 0 : i / (n - 1)));
  const curve = xs.map((x) => curveAt(opts.curve, x));
  const targets = curve.map((e, i) => {
    const [lo, hi] = bpmRanges[segOf(i)];
    return { bpm: lo + e * (hi - lo), energy: eLo + e * (eHi - eLo), curve: e };
  });
  const rising = curve.map((e, i) => (i === 0 ? true : e >= curve[i - 1] - 1e-3));

  // 고정 곡
  const idxById = new Map(pool.map((t, j) => [t.id, j]));
  const lockAt = new Map<number, number>();
  for (const [k, id] of Object.entries(opts.locked ?? {})) {
    let pos = Number(k);
    if (pos === -1) pos = n - 1;
    if (!(pos >= 0 && pos < n)) continue;
    const j = idxById.get(id);
    if (j === undefined) {
      warnings.push('고정한 곡 하나가 BPM·키가 없거나 제외돼 있어서 고정을 풀었습니다.');
      continue;
    }
    lockAt.set(pos, j);
  }
  const lockedIdx = new Set(lockAt.values());

  // 위치 비용 + 후보 추리기
  const pref = pool.map((t) => -Math.min(1.5, 0.1 * (t.playCount ?? 0)) - 0.2 * (t.rating ?? 0));
  const slotCost: Float64Array[] = [];
  const cands: number[][] = [];
  for (let i = 0; i < n; i++) {
    const tg = targets[i];
    const seg = segOf(i);
    const firstOfSeg = segCount > 1 && i > 0 && segOf(i - 1) !== seg;
    const row = new Float64Array(pool.length);
    const allowed: number[] = [];
    for (let j = 0; j < pool.length; j++) {
      if (segCount > 1) {
        // 구간의 장르만. 구간이 바뀌는 첫 자리는 앞 장르 곡도 "다리 곡"으로 허용
        const ok = famOf[j] === fams[seg] || (firstOfSeg && famOf[j] === fams[seg - 1]);
        if (!ok && !lockedIdx.has(j)) {
          row[j] = Infinity;
          continue;
        }
      }
      row[j] =
        W.bpm * Math.abs(pool[j].bpm! - tg.bpm) + W.energy * Math.abs(energyOf[j].value - tg.energy) + pref[j] + W.noise * hash01(seed, i, j);
      allowed.push(j);
    }
    slotCost.push(row);
    allowed.sort((a, b) => row[a] - row[b]);
    const top = allowed.filter((j) => !lockedIdx.has(j)).slice(0, K);
    const lj = lockAt.get(i);
    cands.push(lj !== undefined ? [lj] : top);
  }

  const link = (b: Beam, j: number, i: number): number => {
    const p = b.seq[b.seq.length - 1];
    if (p === undefined) return 0;
    const a = pool[p];
    const c = pool[j];
    let cost = keyCost(a, c, rising[i], bold) + tempoJumpCost(a, c, segOf(i) !== segOf(i - 1));
    const ar = artistOf[j];
    if (ar) {
      if (artistOf[p] === ar) cost += W.sameArtist;
      else if (b.seq.slice(-3).some((q) => artistOf[q] === ar)) cost += W.nearArtist;
    }
    return cost;
  };

  let beams: Beam[] = [{ seq: [], costs: [], cost: 0, ids: new Set(), songs: new Set() }];
  for (let i = 0; i < n; i++) {
    const row = slotCost[i];
    const expand = (list: number[]) => {
      const out: { b: Beam; j: number; step: number; total: number }[] = [];
      for (const b of beams) {
        for (const j of list) {
          if (b.ids.has(j) || b.songs.has(songOf[j])) continue;
          const step = row[j] + link(b, j, i);
          out.push({ b, j, step, total: b.cost + step });
        }
      }
      return out;
    };
    let ex = expand(cands[i]);
    if (!ex.length && !lockAt.has(i)) {
      // 추린 후보를 다 썼으면 전체에서 다시
      ex = expand(pool.map((_, j) => j).filter((j) => Number.isFinite(row[j]) && !lockedIdx.has(j)));
    }
    if (!ex.length) {
      warnings.push(`${i + 1}번째 자리에 넣을 곡이 없어서 ${i}곡에서 멈췄습니다.`);
      break;
    }
    ex.sort((a, b) => a.total - b.total);
    // 같은 곡으로 끝나는 빔이 너무 많으면 다양성이 사라지므로 마지막 곡당 2개까지만
    // (고정 자리는 모든 빔이 같은 곡이라 제한하지 않는다)
    const perLast = new Map<number, number>();
    const capPerLast = lockAt.has(i) ? Infinity : 2;
    const next: Beam[] = [];
    for (const e of ex) {
      const c = perLast.get(e.j) ?? 0;
      if (c >= capPerLast) continue;
      perLast.set(e.j, c + 1);
      const ids = new Set(e.b.ids).add(e.j);
      const songs = new Set(e.b.songs).add(songOf[e.j]);
      next.push({ seq: [...e.b.seq, e.j], costs: [...e.b.costs, e.step], cost: e.total, ids, songs });
      if (next.length >= width) break;
    }
    beams = next;
  }

  const best = beams[0];
  const slots: SetSlot[] = best.seq.map((j, i) => ({
    track: pool[j],
    energy: energyOf[j],
    target: targets[i],
    segment: segOf(i),
    locked: lockAt.get(i) === j,
    cost: best.costs[i],
  }));

  let clashes = 0;
  let bigJumps = 0;
  for (let i = 1; i < slots.length; i++) {
    const a = slots[i - 1].track;
    const b = slots[i].track;
    if (relation(a.camelot, b.camelot)?.id === 'clash') clashes++;
    if (tempoJumpCost(a, b, false) > 0) bigJumps++;
  }
  const energyError = slots.length ? slots.reduce((s, x) => s + Math.abs(x.energy.value - x.target.energy), 0) / slots.length : 0;
  const estimatedEnergy = slots.filter((s) => s.energy.estimated).length;
  if (slots.length && estimatedEnergy / slots.length > 0.5) {
    warnings.push('에너지 값 대부분이 장르·BPM으로 추정한 값이라 곡선과 실제 느낌이 다를 수 있습니다. 코멘트에 "Energy 7"처럼 태그하면 정확해집니다.');
  }
  const totalSec = slots.reduce((s, x) => s + (x.track.durationSec ?? avgTrackSec) * playRatio, 0);
  if (slots.length && Math.abs(totalSec - opts.minutes * 60) > opts.minutes * 60 * 0.1) {
    warnings.push('예상 재생 시간이 목표보다 10% 이상 차이 납니다. 실제 시간은 곡 길이와 믹스 방식에 따라 달라집니다.');
  }

  return {
    slots,
    n,
    totalCost: best.cost,
    totalSec,
    avgTrackSec,
    bpmRanges,
    energyRange: [eLo, eHi],
    clashes,
    bigJumps,
    energyError,
    estimatedEnergy,
    poolSize: pool.length,
    warnings,
    ms: Math.round(performance.now() - t0),
  };
}

/**
 * i번째 자리를 바꿀 대안. 앞뒤 곡은 그대로 두고, 그 사이에 가장 잘 맞는 곡 k개.
 */
export function alternativesFor(
  all: Track[],
  result: SetResult,
  i: number,
  opts: Pick<BuildOptions, 'bold' | 'excluded' | 'poolIds' | 'families' | 'energies'>,
  k = 5,
): { track: Track; cost: number }[] {
  const slots = result.slots;
  const slot = slots[i];
  if (!slot) return [];
  const energies = opts.energies ?? computeEnergies(all);
  const used = new Set(slots.map((s) => songKey(s.track)));
  const prev = slots[i - 1]?.track;
  const next = slots[i + 1]?.track;
  const curPrev = i > 0 ? slots[i - 1].target.curve : slot.target.curve;
  const rising = slot.target.curve >= curPrev - 1e-3;
  const risingNext = slots[i + 1] ? slots[i + 1].target.curve >= slot.target.curve - 1e-3 : true;
  const out: { track: Track; cost: number }[] = [];
  for (const t of eligiblePool(all, { ...opts, families: opts.families && opts.families.length === 1 ? opts.families : undefined })) {
    if (used.has(songKey(t))) continue;
    const e = energies.get(t.id)?.value ?? 5;
    let c = W.bpm * Math.abs(t.bpm! - slot.target.bpm) + W.energy * Math.abs(e - slot.target.energy);
    c -= Math.min(1.5, 0.1 * (t.playCount ?? 0)) + 0.2 * (t.rating ?? 0);
    if (prev) c += keyCost(prev, t, rising, !!opts.bold) + tempoJumpCost(prev, t, false) + (artistKey(prev) && artistKey(prev) === artistKey(t) ? W.sameArtist : 0);
    if (next) c += keyCost(t, next, risingNext, !!opts.bold) + tempoJumpCost(t, next, false) + (artistKey(next) && artistKey(next) === artistKey(t) ? W.sameArtist : 0);
    out.push({ track: t, cost: c });
  }
  return out.sort((a, b) => a.cost - b.cost).slice(0, k);
}
