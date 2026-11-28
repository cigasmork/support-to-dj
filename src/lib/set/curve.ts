/** 셋 에너지 곡선. 진행도 x(0~1)에서 에너지 e(0~1). */
export interface CurvePoint {
  x: number;
  e: number;
}

export type PresetId = 'warmup' | 'build' | 'peak' | 'journey';

export const PRESETS: Record<PresetId, { label: string; hint: string; points: number[] }> = {
  warmup: { label: '웜업', hint: '낮게 시작해서 천천히 중간까지. 오프닝 셋용.', points: [0.1, 0.2, 0.3, 0.42, 0.5] },
  build: { label: '빌드업', hint: '낮은 곳에서 최고점까지 꾸준히.', points: [0.1, 0.3, 0.55, 0.8, 1] },
  peak: { label: '피크타임', hint: '높게 시작해서 계속 높게, 끝에 살짝 내림.', points: [0.7, 0.85, 0.95, 1, 0.88] },
  journey: { label: '여정', hint: '올리고, 한 번 내렸다가, 다시 최고점.', points: [0.2, 0.5, 0.85, 0.45, 0.95] },
};

export const PRESET_ORDER: PresetId[] = ['warmup', 'build', 'peak', 'journey'];

/** 프리셋 → 같은 간격의 점들 */
export function presetPoints(id: PresetId): CurvePoint[] {
  const p = PRESETS[id].points;
  return p.map((e, i) => ({ x: i / (p.length - 1), e }));
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/** 점 사이를 부드럽게(smoothstep) 잇는다. 점은 x 순서로 정렬돼 있어야 한다. */
export function curveAt(points: CurvePoint[], x: number): number {
  if (!points.length) return 0.5;
  const t = clamp01(x);
  if (t <= points[0].x) return clamp01(points[0].e);
  const last = points[points.length - 1];
  if (t >= last.x) return clamp01(last.e);
  let j = 0;
  while (j < points.length - 2 && t > points[j + 1].x) j++;
  const a = points[j];
  const b = points[j + 1];
  const u = (t - a.x) / Math.max(1e-9, b.x - a.x);
  const s = u * u * (3 - 2 * u);
  return clamp01(a.e + (b.e - a.e) * s);
}

/** 주소에 넣기 위한 짧은 문자열 "10,30,55,80,100" */
export function encodePoints(points: CurvePoint[]): string {
  return points.map((p) => Math.round(clamp01(p.e) * 100)).join(',');
}

export function decodePoints(s: string | null | undefined): CurvePoint[] | undefined {
  if (!s) return undefined;
  const v = s.split(',').map(Number);
  if (v.length < 2 || v.length > 12 || v.some((n) => !Number.isFinite(n))) return undefined;
  return v.map((e, i) => ({ x: i / (v.length - 1), e: clamp01(e / 100) }));
}
