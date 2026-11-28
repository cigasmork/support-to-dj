/** 셋 안의 곡 사이마다 "어떻게 섞을지" 안내. */
import { MOVES, relation, tempoFit, TECHNIQUE_LABEL, type MoveInfo } from '../harmony/camelot';
import type { Track } from '../library/types';

export type TempoKind = 'blend' | 'double' | 'half' | 'ride' | 'echo';

export const TEMPO_LABEL: Record<TempoKind, string> = {
  blend: '블렌드',
  double: '더블 타임 블렌드',
  half: '하프 타임 블렌드',
  ride: '루프 걸고 템포 옮기기',
  echo: '에코 아웃',
};

export interface Transition {
  tempo: TempoKind;
  /** 다음 곡을 지금 템포에 맞출 때 바꿔야 하는 비율(%) */
  diffPct: number;
  move?: MoveInfo;
  tempoText: string;
  keyText: string;
  /** 키 충돌 */
  clash: boolean;
  /** 템포를 6% 넘게 옮겨야 함(반/두 배 제외) */
  bigJump: boolean;
}

const r = (b: number) => Math.round(b);

export function describeTransition(a: Track, b: Track): Transition {
  let tempo: TempoKind = 'blend';
  let diffPct = 0;
  let tempoText = 'BPM 정보가 없어서 템포 안내를 할 수 없습니다.';
  if (a.bpm && b.bpm) {
    const fit = tempoFit(b.bpm, a.bpm);
    diffPct = fit.diffPct;
    const pct = Math.abs(diffPct);
    const A = r(a.bpm);
    const B = r(b.bpm);
    if (pct <= 6 && fit.ratio === 1) {
      tempo = 'blend';
      tempoText = `${A} → ${B} BPM. 템포를 맞추고 평소처럼 섞으세요.`;
    } else if (pct <= 6) {
      tempo = fit.ratio === 2 ? 'double' : 'half';
      tempoText = `${A} → ${B} BPM은 같은 박입니다. 템포는 그대로 두고 비트만 맞춰 섞으세요.`;
    } else if (pct <= 25) {
      tempo = 'ride';
      const bars = pct > 16 ? 16 : 8;
      tempoText =
        `${A} → ${B} BPM(${pct.toFixed(0)}%). 앞 곡의 마지막 깨끗한 마디를 루프로 걸고, 키 락을 켠 채 ${bars}마디에 걸쳐 템포를 옮긴 뒤 다음 곡을 1박에 넣으세요.` +
        (pct > 10 ? ' 피치 범위를 넓게(±16%) 해 두세요.' : '');
    } else {
      tempo = 'echo';
      tempoText = `${A} → ${B} BPM(${pct.toFixed(0)}%)은 템포 차이가 커서 이어 탈 수 없습니다. 앞 곡을 에코로 빼고 다음 곡을 1박에 깔끔하게 넣으세요.`;
    }
  }

  const move = relation(a.camelot, b.camelot);
  let keyText = '키 정보가 없습니다.';
  if (move) {
    keyText =
      move.id === 'clash'
        ? `키 충돌(${a.camelot} → ${b.camelot}). 겹치는 시간을 아주 짧게 하세요.`
        : `${a.camelot} → ${b.camelot} · ${move.label} · ${TECHNIQUE_LABEL[move.technique]}`;
  }
  return {
    tempo,
    diffPct,
    move,
    tempoText,
    keyText,
    clash: move?.id === MOVES.clash.id,
    bigJump: tempo === 'ride' || tempo === 'echo',
  };
}
