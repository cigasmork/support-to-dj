/**
 * 카멜롯 휠 위의 키 관계. Key wheel, Set builder, Gig check가 함께 쓴다.
 * 키는 "1A"~"12B" (A = 단조, B = 장조). 번호는 12 다음에 1로 돈다.
 */
import { parseCamelot } from '../library/keys';

export type MoveId = 'same' | 'up1' | 'down1' | 'mode' | 'diagonal' | 'up2' | 'down2' | 'up7' | 'opposite' | 'clash';

/** 섞는 방법: 길게 블렌드 / 짧게 섞기 / 1박에 컷 */
export type Technique = 'blend' | 'quick' | 'cut';

export interface MoveInfo {
  id: MoveId;
  label: string;
  feel: string;
  technique: Technique;
  /** 이동 비용. 0이면 그냥 섞어도 된다. Set builder와 같은 값. */
  cost: number;
}

export const MOVES: Record<MoveId, MoveInfo> = {
  same: { id: 'same', label: '같은 키', feel: '가장 안전합니다.', technique: 'blend', cost: 0 },
  up1: { id: 'up1', label: '+1', feel: '살짝 올라갑니다.', technique: 'blend', cost: 0 },
  down1: { id: 'down1', label: '−1', feel: '살짝 차분해집니다.', technique: 'blend', cost: 0 },
  mode: { id: 'mode', label: '장↔단 전환', feel: '같은 음, 밝기만 바뀝니다.', technique: 'blend', cost: 0.5 },
  diagonal: { id: 'diagonal', label: '대각선', feel: '색이 부드럽게 바뀝니다.', technique: 'blend', cost: 1.5 },
  up2: { id: 'up2', label: '+2', feel: '확실히 올라갑니다. 짧게 섞으세요.', technique: 'quick', cost: 1.2 },
  down2: { id: 'down2', label: '−2', feel: '확실히 내려갑니다. 짧게 섞으세요.', technique: 'quick', cost: 1.5 },
  up7: { id: 'up7', label: '+7 (반음 위)', feel: '큰 상승. 멜로디가 부딪히니 빨리 넘기세요.', technique: 'quick', cost: 2 },
  opposite: { id: 'opposite', label: '반대편 (+6)', feel: '리셋. 섞지 말고 1박에 컷하세요.', technique: 'cut', cost: 6 },
  clash: { id: 'clash', label: '키 충돌', feel: '겹치면 불협화음. 겹치는 시간을 아주 짧게.', technique: 'cut', cost: 7 },
};

/** 휠에 보여주는 순서(충돌 제외) */
export const MOVE_ORDER: MoveId[] = ['same', 'up1', 'down1', 'mode', 'diagonal', 'up2', 'down2', 'up7', 'opposite'];

export const TECHNIQUE_LABEL: Record<Technique, string> = { blend: '블렌드', quick: '짧게 섞기', cut: '컷만' };

export function wrap12(n: number): number {
  return ((((n - 1) % 12) + 12) % 12) + 1;
}

const key = (n: number, minor: boolean) => `${wrap12(n)}${minor ? 'A' : 'B'}`;

/** 기준 키에서 각 이동의 도착 키 */
export function moveTargets(from: string): { move: MoveInfo; key: string }[] {
  const p = parseCamelot(from);
  if (!p) return [];
  const { number: n, minor } = p;
  const targets: Record<Exclude<MoveId, 'clash'>, string> = {
    same: key(n, minor),
    up1: key(n + 1, minor),
    down1: key(n - 1, minor),
    mode: key(n, !minor),
    diagonal: minor ? key(n + 1, false) : key(n - 1, true),
    up2: key(n + 2, minor),
    down2: key(n - 2, minor),
    up7: key(n + 7, minor),
    opposite: key(n + 6, minor),
  };
  return MOVE_ORDER.map((id) => ({ move: MOVES[id], key: targets[id as Exclude<MoveId, 'clash'>] }));
}

/** a에서 b로 갈 때의 이동 종류. 둘 중 하나라도 키가 아니면 undefined. */
export function relation(a: string | undefined, b: string | undefined): MoveInfo | undefined {
  const pa = parseCamelot(a);
  const pb = parseCamelot(b);
  if (!pa || !pb) return undefined;
  const d = (((pb.number - pa.number) % 12) + 12) % 12; // 0..11
  if (pa.minor === pb.minor) {
    switch (d) {
      case 0:
        return MOVES.same;
      case 1:
        return MOVES.up1;
      case 11:
        return MOVES.down1;
      case 2:
        return MOVES.up2;
      case 10:
        return MOVES.down2;
      case 7:
        return MOVES.up7;
      case 6:
        return MOVES.opposite;
      default:
        return MOVES.clash;
    }
  }
  if (d === 0) return MOVES.mode;
  if (pa.minor && d === 1) return MOVES.diagonal; // 8A → 9B
  if (!pa.minor && d === 11) return MOVES.diagonal; // 8B → 7A
  return MOVES.clash;
}

/** 키를 반음 단위로 옮긴다. 반음 하나 = 카멜롯 +7. */
export function shiftKey(k: string, semitones: number): string {
  const p = parseCamelot(k);
  if (!p) return k;
  return key(p.number + 7 * semitones, p.minor);
}

export interface EffectiveKey {
  key: string;
  /** 실제 반음 이동(소수) */
  semitones: number;
  /** 반올림한 반음 이동 */
  shift: number;
  /** ±0.5반음 근처라 어느 키로 들릴지 애매함 */
  boundary: boolean;
  /** boundary일 때 반대쪽으로 반올림한 키 */
  alt?: string;
}

/**
 * 키 락 없이 원래 BPM에서 목표 BPM으로 바꾸면 들리는 키.
 * 반음 수 = 12 × log2(목표 / 원래).
 */
export function effectiveKey(k: string, fromBpm: number, toBpm: number): EffectiveKey {
  if (!(fromBpm > 0) || !(toBpm > 0)) return { key: k, semitones: 0, shift: 0, boundary: false };
  const semitones = 12 * Math.log2(toBpm / fromBpm);
  const shift = Math.round(semitones);
  const frac = Math.abs(semitones - shift);
  const boundary = frac > 0.35;
  const other = semitones > shift ? shift + 1 : shift - 1;
  return {
    key: shiftKey(k, shift),
    semitones,
    shift,
    boundary,
    ...(boundary ? { alt: shiftKey(k, other) } : {}),
  };
}

/** 후보 BPM을 반/두 배까지 고려해 목표에 가장 가깝게 맞추는 비율과 차이(%). */
export function tempoFit(candidateBpm: number, targetBpm: number): { ratio: 0.5 | 1 | 2; diffPct: number; playedBpm: number } {
  let best: { ratio: 0.5 | 1 | 2; diffPct: number; playedBpm: number } = { ratio: 1, diffPct: Infinity, playedBpm: candidateBpm };
  for (const r of [1, 2, 0.5] as const) {
    const bpm = candidateBpm * r;
    const diffPct = ((targetBpm - bpm) / bpm) * 100;
    if (Math.abs(diffPct) < Math.abs(best.diffPct) - 1e-9) best = { ratio: r, diffPct, playedBpm: bpm };
  }
  return best;
}
