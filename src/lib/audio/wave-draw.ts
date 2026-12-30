/** 3밴드 파형 그리기와 비트 선 계산. 표의 작은 파형, 재생 줄, 오디오 분석 화면이 함께 쓴다. */
import type { BeatgridMarker } from '../library/types';
import type { Waveform } from './waveform';

/** 파랑 저음 / 주황 중음 / 흰색 고음(DJ 앱의 3밴드 색) */
const BANDS = [
  { band: 'low', color: 'rgba(60,120,255,0.9)', scale: 1 },
  { band: 'mid', color: 'rgba(255,150,60,0.85)', scale: 0.85 },
  { band: 'high', color: 'rgba(255,255,255,0.75)', scale: 0.6 },
] as const;

/** 캔버스를 화면 크기에 맞추고 비운다. 돌려주는 크기는 실제 픽셀 */
export function fitCanvas(c: HTMLCanvasElement): { ctx: CanvasRenderingContext2D; W: number; H: number; dpr: number } | undefined {
  const ctx = c.getContext('2d');
  if (!ctx || !c.clientWidth) return undefined;
  const dpr = window.devicePixelRatio || 1;
  const W = Math.max(1, Math.round(c.clientWidth * dpr));
  const H = Math.max(1, Math.round(c.clientHeight * dpr));
  if (c.width !== W) c.width = W;
  if (c.height !== H) c.height = H;
  ctx.clearRect(0, 0, W, H);
  return { ctx, W, H, dpr };
}

/** start초부터 span초를 폭 W에 그린다. from이 bottom이면 아래에서 위로만 */
export function drawBands(
  ctx: CanvasRenderingContext2D,
  w: Waveform,
  W: number,
  H: number,
  { start = 0, span = w.cols * w.secPerCol, from = 'middle' }: { start?: number; span?: number; from?: 'middle' | 'bottom' } = {},
) {
  const colAt = (sec: number) => Math.floor(sec / w.secPerCol);
  const base = from === 'middle' ? H / 2 : H;
  for (const { band, color, scale } of BANDS) {
    const arr = w[band];
    ctx.fillStyle = color;
    for (let x = 0; x < W; x++) {
      const c0 = colAt(start + (x / W) * span);
      const c1 = Math.max(c0, colAt(start + ((x + 1) / W) * span) - 1);
      let v = 0;
      for (let k = Math.max(0, c0); k <= c1; k++) v = Math.max(v, arr[k] ?? 0);
      if (!v) continue;
      const h = (v / 255) * base * scale;
      ctx.fillRect(x, base - h, 1, from === 'middle' ? h * 2 : h);
    }
  }
}

/** from~to초 사이의 박. 템포가 바뀌는 곡은 마커마다 다시 센다. bar는 마디 첫 박 */
export function beatsBetween(grid: BeatgridMarker[], from: number, to: number): { sec: number; bar: boolean }[] {
  const out: { sec: number; bar: boolean }[] = [];
  grid.forEach((m, i) => {
    if (!(m.bpm > 0)) return;
    const period = 60 / m.bpm;
    // 첫 마커는 그 앞으로도 이어진다고 본다
    const lo = Math.max(from, i === 0 ? 0 : m.startSec);
    const hi = Math.min(to, grid[i + 1]?.startSec ?? Infinity);
    for (let k = Math.ceil((lo - m.startSec) / period - 1e-6); ; k++) {
      const sec = m.startSec + k * period;
      if (sec > hi || (i < grid.length - 1 && sec >= hi - 1e-6)) break;
      out.push({ sec, bar: (((k + (m.beatInBar ?? 1) - 1) % 4) + 4) % 4 === 0 });
    }
  });
  return out;
}
