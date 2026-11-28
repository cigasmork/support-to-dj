/**
 * 셋의 곡 사이마다 전환 지점을 메모리 큐로 넣는다(Rekordbox XML·Traktor NML로 내보낼 때).
 *
 * - 앞 곡: "아웃" = 곡의 PLAY_RATIO(65%) 지점 바로 앞 8마디(프레이즈) 경계. Set builder가 셋 길이와
 *   곡 수를 같은 비율로 정하므로 타임라인과 맞는다. 겹칠 마디가 곡 끝 전에 다 들어가지 않으면 더 앞으로 당긴다.
 *   템포를 루프로 옮겨야 하면 그 자리에 8마디 루프.
 * - 다음 곡: "인" = 첫 박(비트그리드 시작), "앞 곡 다 빼기" = 인 + 겹칠 마디.
 * 핫큐는 사용자가 찍어 둔 것을 덮어쓰지 않도록 쓰지 않는다. 이름 앞에 "SB"를 붙여 나중에 골라 지우기 쉽게 한다.
 * 음원 구조(인트로·브레이크)를 분석하지 않은 추정이므로 화면에서 그렇다고 알린다.
 */
import type { Cue, Track } from '../library/types';
import { PLAY_RATIO } from './build';
import { describeTransition, type TempoKind } from './transition';

export const CUE_PREFIX = 'SB';
/** 프레이즈 길이(마디) */
const PHRASE = 8;

export interface TransitionPlan {
  fromId: string;
  toId: string;
  tempo: TempoKind;
  /** 겹치는 마디 수(에코 아웃은 0) */
  bars: number;
  /** 앞 곡에서 섞기 시작할 위치(초) */
  outSec?: number;
  /** 다음 곡을 넣을 위치(초) */
  inSec?: number;
  /** BPM이나 길이를 몰라 큐를 못 넣음 */
  skipped?: string;
}

/** 키 이동 방법·템포 방법 → 겹칠 마디 수 */
export function overlapBars(a: Track, b: Track): { bars: number; tempo: TempoKind } {
  const tr = describeTransition(a, b);
  if (tr.tempo === 'echo') return { bars: 0, tempo: tr.tempo };
  if (tr.tempo === 'ride') return { bars: 8, tempo: tr.tempo };
  if (tr.clash) return { bars: 4, tempo: tr.tempo };
  const t = tr.move?.technique;
  return { bars: t === 'blend' ? 32 : t === 'quick' ? 16 : t === 'cut' ? 8 : 16, tempo: tr.tempo };
}

const barSec = (bpm: number) => (4 * 60) / bpm;
const anchorOf = (t: Track) => t.beatgrid[0]?.startSec ?? 0;
const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** 앞 곡에서 섞기 시작할 프레이즈 경계 */
export function mixOutSec(a: Track, bars: number, playRatio = PLAY_RATIO): number | undefined {
  if (!a.bpm || !a.durationSec) return undefined;
  const bar = barSec(a.bpm);
  const anchor = anchorOf(a);
  // 겹치는 동안 곡이 끝나지 않게, 끝에서 2마디 여유를 둔다. 에코 아웃은 끝 8마디 전
  const latest = Math.min(a.durationSec - (bars > 0 ? bars + 2 : PHRASE) * bar, anchor + (a.durationSec - anchor) * playRatio);
  const phrase = PHRASE * bar;
  const n = Math.floor((latest - anchor) / phrase);
  if (n < 1) return undefined;
  return r3(anchor + n * phrase);
}

/** 셋 타임라인(곡마다 시작 시각). 전환 큐가 있으면 그 위치로, 없으면 곡 길이 × PLAY_RATIO로 */
export function setTimeline(order: Track[], plans: TransitionPlan[], fallbackSec: number): number[] {
  const starts: number[] = [];
  for (let i = 0; i < order.length; i++) {
    if (i === 0) {
      starts.push(0);
      continue;
    }
    const prev = order[i - 1];
    const p = plans[i - 1];
    // 앞 곡을 "인" 지점부터 틀었다고 보고, 아웃 지점에서 다음 곡이 시작한다
    const prevIn = i >= 2 ? (plans[i - 2]?.inSec ?? 0) : anchorOf(prev);
    const played = p?.outSec !== undefined ? p.outSec - prevIn : (prev.durationSec ?? fallbackSec) * PLAY_RATIO;
    starts.push(starts[i - 1] + Math.max(0, played));
  }
  return starts;
}

function addCue(t: Track, c: Cue): Track {
  if (t.cues.some((x) => x.hotcue === null && Math.abs(x.startSec - c.startSec) < 0.05 && x.name === c.name)) return t;
  return { ...t, cues: [...t.cues, c].sort((x, y) => x.startSec - y.startSec) };
}

const short = (s: string) => (s.length > 24 ? `${s.slice(0, 23)}…` : s);

/**
 * 셋 순서대로 전환 큐를 넣은 곡 사본과 계획을 돌려준다. 원래 곡은 바꾸지 않는다.
 * 같은 곡이 두 번 나오면 큐가 모두 들어간다.
 */
export function transitionCues(order: Track[]): { tracks: Map<string, Track>; plans: TransitionPlan[]; added: number } {
  const out = new Map<string, Track>(order.map((t) => [t.id, t]));
  const plans: TransitionPlan[] = [];
  let added = 0;
  const put = (id: string, c: Cue) => {
    const before = out.get(id)!;
    const after = addCue(before, c);
    if (after !== before) {
      out.set(id, after);
      added++;
    }
  };

  for (let i = 1; i < order.length; i++) {
    const a = order[i - 1];
    const b = order[i];
    const { bars, tempo } = overlapBars(a, b);
    const plan: TransitionPlan = { fromId: a.id, toId: b.id, tempo, bars };
    const outSec = mixOutSec(a, bars);
    if (outSec === undefined) {
      plan.skipped = !a.bpm ? '앞 곡 BPM이 없음' : !a.durationSec ? '앞 곡 길이를 모름' : '앞 곡이 너무 짧음';
      plans.push(plan);
      continue;
    }
    plan.outSec = outSec;
    const toName = short(b.title);
    if (tempo === 'ride') {
      put(a.id, { type: 'loop', hotcue: null, startSec: outSec, endSec: r3(outSec + 8 * barSec(a.bpm!)), name: `${CUE_PREFIX} 루프·템포 옮기기 → ${toName}` });
    } else {
      put(a.id, { type: 'cue', hotcue: null, startSec: outSec, name: `${CUE_PREFIX} ${tempo === 'echo' ? '에코 아웃' : `아웃 ${bars}마디`} → ${toName}` });
    }
    const inSec = r3(anchorOf(b));
    plan.inSec = inSec;
    put(b.id, { type: 'cue', hotcue: null, startSec: inSec, name: `${CUE_PREFIX} 인 ← ${short(a.title)}` });
    if (bars > 0 && b.bpm) {
      const done = r3(inSec + bars * barSec(b.bpm));
      if (!b.durationSec || done < b.durationSec) put(b.id, { type: 'cue', hotcue: null, startSec: done, name: `${CUE_PREFIX} 앞 곡 다 빼기` });
    }
    plans.push(plan);
  }
  return { tracks: out, plans, added };
}
