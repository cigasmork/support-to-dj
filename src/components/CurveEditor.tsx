import { useRef, useState } from 'react';
import { curveAt, type CurvePoint } from '../lib/set/curve';

const VW = 1000;
const VH = 220;
const PAD = { l: 44, r: 18, t: 16, b: 30 };
const IW = VW - PAD.l - PAD.r;
const IH = VH - PAD.t - PAD.b;
const sx = (x: number) => PAD.l + x * IW;
const sy = (e: number) => PAD.t + (1 - e) * IH;

export interface CurveDot {
  x: number;
  /** 0~1로 맞춘 실제 에너지 */
  e: number;
  label: string;
  estimated?: boolean;
}

/**
 * 에너지 곡선 편집기. 점을 위아래로 끌어 모양을 바꾼다(놓을 때 onCommit).
 * 실제로 고른 곡들의 에너지를 점으로 겹쳐 보여준다.
 */
export function CurveEditor({
  points,
  onCommit,
  dots,
  segments,
}: {
  points: CurvePoint[];
  onCommit: (p: CurvePoint[]) => void;
  dots: CurveDot[];
  /** 장르 여정 구간 이름(2개 이상일 때 경계선) */
  segments?: string[];
}) {
  const svg = useRef<SVGSVGElement>(null);
  // 끄는 중인 상태는 ref에 둔다. 누름·움직임·뗌이 한 렌더 안에 연달아 와도(빠른 드래그, 터치) 놓치지 않게.
  const dragRef = useRef<{ i: number; pts: CurvePoint[] } | null>(null);
  const [drag, setDragState] = useState<{ i: number; pts: CurvePoint[] } | null>(null);
  const setDrag = (d: { i: number; pts: CurvePoint[] } | null) => {
    dragRef.current = d;
    setDragState(d);
  };
  const pts = drag?.pts ?? points;

  const path = Array.from({ length: 101 }, (_, k) => {
    const x = k / 100;
    return `${k ? 'L' : 'M'}${sx(x).toFixed(1)},${sy(curveAt(pts, x)).toFixed(1)}`;
  }).join('');
  const area = `${path}L${sx(1)},${sy(0)}L${sx(0)},${sy(0)}Z`;

  const eFromEvent = (ev: React.PointerEvent) => {
    const r = svg.current!.getBoundingClientRect();
    const y = ((ev.clientY - r.top) / r.height) * VH;
    return Math.max(0, Math.min(1, 1 - (y - PAD.t) / IH));
  };
  const move = (ev: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d) return;
    const e = Math.round(eFromEvent(ev) * 100) / 100;
    setDrag({ i: d.i, pts: d.pts.map((p, j) => (j === d.i ? { ...p, e } : p)) });
  };
  const end = () => {
    const d = dragRef.current;
    if (d) onCommit(d.pts);
    setDrag(null);
  };
  const nudge = (i: number, d: number) => onCommit(points.map((p, j) => (j === i ? { ...p, e: Math.max(0, Math.min(1, Math.round((p.e + d) * 100) / 100)) } : p)));

  return (
    <svg
      ref={svg}
      className={`curve${drag ? ' dragging' : ''}`}
      viewBox={`0 0 ${VW} ${VH}`}
      onPointerMove={move}
      onPointerUp={end}
      onPointerLeave={end}
      role="group"
      aria-label="에너지 곡선. 점을 위아래로 끌거나, 점을 고르고 위·아래 화살표로 바꿉니다."
    >
      {[0, 0.25, 0.5, 0.75, 1].map((e) => (
        <line key={e} className="grid" x1={PAD.l} x2={VW - PAD.r} y1={sy(e)} y2={sy(e)} />
      ))}
      <text className="axis" x={PAD.l - 8} y={sy(1) + 4}>
        높음
      </text>
      <text className="axis" x={PAD.l - 8} y={sy(0) + 4}>
        낮음
      </text>
      <text className="axis start" x={PAD.l} y={VH - 8}>
        시작
      </text>
      <text className="axis end" x={VW - PAD.r} y={VH - 8}>
        끝
      </text>
      {segments && segments.length > 1 &&
        segments.map((name, s) => (
          <g key={name + s}>
            {s > 0 && <line className="seg-line" x1={sx(s / segments.length)} x2={sx(s / segments.length)} y1={PAD.t} y2={VH - PAD.b} />}
            <text className="seg-name" x={sx((s + 0.5) / segments.length)} y={PAD.t + 12}>
              {name}
            </text>
          </g>
        ))}
      <path className="curve-area" d={area} />
      <path className="curve-line" d={path} />
      {dots.map((d, k) => (
        <circle key={k} className={`dot${d.estimated ? ' est' : ''}`} cx={sx(d.x)} cy={sy(d.e)} r={6}>
          <title>{d.label}</title>
        </circle>
      ))}
      {pts.map((p, i) => (
        <g
          key={i}
          className="handle"
          tabIndex={0}
          role="slider"
          aria-label={`곡선 점 ${i + 1}`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(p.e * 100)}
          onPointerDown={(ev) => {
            (ev.target as Element).setPointerCapture?.(ev.pointerId);
            setDrag({ i, pts });
          }}
          onKeyDown={(ev) => {
            if (ev.key === 'ArrowUp') {
              ev.preventDefault();
              nudge(i, 0.05);
            } else if (ev.key === 'ArrowDown') {
              ev.preventDefault();
              nudge(i, -0.05);
            }
          }}
        >
          <circle cx={sx(p.x)} cy={sy(p.e)} r={18} className="handle-hit" />
          <circle cx={sx(p.x)} cy={sy(p.e)} r={8} className="handle-dot" />
        </g>
      ))}
    </svg>
  );
}
