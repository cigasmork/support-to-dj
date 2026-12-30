/** 통계 화면의 그래프에 쓸 값 */
import type { Track } from './types';

export interface Bin {
  from: number;
  /** 이 값은 포함하지 않는다 */
  to: number;
  count: number;
}

/**
 * BPM 분포. 대부분의 곡이 있는 범위(양 끝 2%를 뺀)만 칸으로 나누고, 벗어난 곡 수는 따로 센다.
 * 두 배·절반으로 잘못 잡힌 몇 곡 때문에 그래프가 눌리지 않게 하려는 것이다.
 */
export function bpmHistogram(tracks: Track[], maxBins = 24): { bins: Bin[]; below: number; above: number } {
  const v = tracks.map((t) => t.bpm).filter((b): b is number => !!b && b > 0).sort((a, b) => a - b);
  if (!v.length) return { bins: [], below: 0, above: 0 };
  const cut = Math.floor(v.length * 0.02);
  const lo = v[cut];
  const hi = v[v.length - 1 - cut];
  const step = [1, 2, 5, 10, 20].find((s) => Math.floor(hi / s) - Math.floor(lo / s) + 1 <= maxBins) ?? 50;
  const start = Math.floor(lo / step) * step;
  const n = Math.floor(hi / step) - Math.floor(lo / step) + 1;
  const bins: Bin[] = Array.from({ length: n }, (_, i) => ({ from: start + i * step, to: start + (i + 1) * step, count: 0 }));
  let below = 0;
  let above = 0;
  for (const b of v) {
    const i = Math.floor((b - start) / step);
    if (i < 0) below++;
    else if (i >= n) above++;
    else bins[i].count++;
  }
  return { bins, below, above };
}

/** 추가한 해마다 곡 수. 중간에 빈 해도 0으로 넣는다 */
export function addedByYear(tracks: Track[]): { year: number; count: number }[] {
  const m = new Map<number, number>();
  for (const t of tracks) {
    const y = Number(t.dateAdded?.slice(0, 4));
    if (y > 1900) m.set(y, (m.get(y) ?? 0) + 1);
  }
  if (!m.size) return [];
  const years = [...m.keys()];
  const lo = Math.min(...years);
  return Array.from({ length: Math.max(...years) - lo + 1 }, (_, i) => ({ year: lo + i, count: m.get(lo + i) ?? 0 }));
}
