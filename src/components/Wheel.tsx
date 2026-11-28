import type { ReactElement } from 'react';
import type { MoveInfo } from '../lib/harmony/camelot';
import { camelotToNoteName } from '../lib/library/keys';
import { keyHue } from './KeyChip';

const C = 300;
const RINGS = { B: [192, 284], A: [104, 188] } as const;

/** n시 방향(12가 맨 위)의 각도(라디안, 위에서 시계방향) */
const ang = (n: number) => ((n % 12) * Math.PI) / 6;
const pt = (r: number, a: number) => [C + r * Math.sin(a), C - r * Math.cos(a)] as const;

function sector(r0: number, r1: number, a0: number, a1: number): string {
  const [x0, y0] = pt(r1, a0);
  const [x1, y1] = pt(r1, a1);
  const [x2, y2] = pt(r0, a1);
  const [x3, y3] = pt(r0, a0);
  return `M${x0.toFixed(2)},${y0.toFixed(2)} A${r1},${r1} 0 0 1 ${x1.toFixed(2)},${y1.toFixed(2)} L${x2.toFixed(2)},${y2.toFixed(2)} A${r0},${r0} 0 0 0 ${x3.toFixed(2)},${y3.toFixed(2)} Z`;
}

export interface WheelProps {
  current: string;
  /** 키 → 이동 정보(충돌 제외) */
  moves: Map<string, MoveInfo>;
  /** 플로어 상태에서 우선하는 도착 키 */
  preferred: Set<string>;
  /** 라이브러리의 키별 곡 수 */
  counts?: Map<string, number>;
  /** 가운데 표시 */
  centerSub?: string;
  onPick: (key: string) => void;
}

export function Wheel({ current, moves, preferred, counts, centerSub, onPick }: WheelProps) {
  const segs: ReactElement[] = [];
  for (const letter of ['B', 'A'] as const) {
    const [r0, r1] = RINGS[letter];
    for (let n = 1; n <= 12; n++) {
      const key = `${n}${letter}`;
      const a = ang(n);
      const gap = 0.012;
      const mv = moves.get(key);
      const isCur = key === current;
      const cls = ['seg', isCur ? 'cur' : mv ? `mv ${mv.technique}` : 'off', preferred.has(key) ? 'pref' : ''].join(' ');
      const [lx, ly] = pt((r0 + r1) / 2, a);
      const count = counts?.get(key);
      segs.push(
        <g
          key={key}
          className={cls}
          style={{ ['--h' as string]: keyHue(key) }}
          role="button"
          tabIndex={0}
          aria-label={`${key} ${camelotToNoteName(key)}${mv ? `, ${mv.label}` : ''}${isCur ? ', 지금 키' : ''}`}
          onClick={() => onPick(key)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onPick(key);
            }
          }}
        >
          <title>{`${key} · ${camelotToNoteName(key)}${mv ? ` · ${mv.label}` : ''}${count ? ` · ${count}곡` : ''}`}</title>
          <path d={sector(r0, r1, a - Math.PI / 12 + gap, a + Math.PI / 12 - gap)} />
          <text x={lx} y={ly - (letter === 'B' ? 8 : 6)} className="seg-key">
            {key}
          </text>
          <text x={lx} y={ly + (letter === 'B' ? 10 : 9)} className="seg-note">
            {camelotToNoteName(key)}
          </text>
          {count !== undefined && count > 0 && (
            <text x={lx} y={ly + (letter === 'B' ? 25 : 21)} className="seg-count">
              {count}
            </text>
          )}
        </g>,
      );
    }
  }
  return (
    <svg className="wheel" viewBox="0 0 600 600" role="group" aria-label="카멜롯 키 휠">
      <circle cx={C} cy={C} r={290} className="wheel-bg" />
      {segs}
      <circle cx={C} cy={C} r={96} className="wheel-hub" />
      <text x={C} y={C - 4} className="hub-key" style={{ ['--h' as string]: keyHue(current) }}>
        {current}
      </text>
      <text x={C} y={C + 26} className="hub-note">
        {camelotToNoteName(current)}
      </text>
      {centerSub && (
        <text x={C} y={C + 48} className="hub-sub">
          {centerSub}
        </text>
      )}
      <text x={C} y={14} className="ring-label">
        바깥: 장조(B) · 안쪽: 단조(A)
      </text>
    </svg>
  );
}
