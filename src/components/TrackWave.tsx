import { memo, useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { drawBands, fitCanvas } from '../lib/audio/wave-draw';
import type { Waveform } from '../lib/audio/waveform';
import type { Track } from '../lib/library/types';
import { media } from '../lib/media/media';

export const useMedia = () => useSyncExternalStore(media.subscribe, media.get);

/** 곡의 파형. undefined = 읽는 중, null = 아직 없음 */
export function useWave(track: Track): Waveform | null | undefined {
  const sub = useCallback((l: () => void) => media.subscribeWave(track, l), [track]);
  return useSyncExternalStore(sub, () => media.wave(track));
}

/** 핫큐 색. 파일에 색이 없으면 DJ 앱의 기본 초록 */
export const cueColor = (c: { color?: string }) => c.color ?? '#28e214';

/** 화면에 들어온 뒤에야 그린다(표에 수백 줄이 있어서) */
function useSeen(ref: React.RefObject<HTMLElement | null>) {
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (!ref.current || seen) return;
    const io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && setSeen(true));
    io.observe(ref.current);
    return () => io.disconnect();
  }, [ref, seen]);
  return seen;
}

/** 표·목록의 작은 파형. 파형이 없으면 빈 줄에 핫큐 위치만 보여 준다. mix는 셋에서 트는 구간 */
export const TrackWave = memo(function TrackWave({ track, mix }: { track: Track; mix?: { from: number; to: number } }) {
  const ref = useRef<HTMLSpanElement>(null);
  const seen = useSeen(ref);
  return (
    <span className="tw" ref={ref} aria-hidden>
      {seen && <Mini track={track} from={mix?.from} to={mix?.to} />}
    </span>
  );
});

function Mini({ track, from, to }: { track: Track; from?: number; to?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const wave = useWave(track);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const c = ref.current!;
    const ro = new ResizeObserver(() => setWidth(c.clientWidth));
    ro.observe(c);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    const fit = ref.current && fitCanvas(ref.current);
    if (!fit) return;
    const { ctx, W, H, dpr } = fit;
    const top = 5 * dpr;
    const dur = track.durationSec ?? (wave ? wave.cols * wave.secPerCol : 0);
    if (wave) {
      ctx.save();
      ctx.translate(0, top);
      drawBands(ctx, wave, W, H - top, { from: 'bottom', span: dur || undefined });
      ctx.restore();
    } else {
      ctx.fillStyle = 'rgba(154,161,174,0.35)';
      ctx.fillRect(0, H - dpr, W, dpr);
    }
    if (!dur) return;
    if (from !== undefined && to !== undefined) {
      // 틀지 않는 앞뒤를 어둡게
      ctx.fillStyle = 'rgba(23,25,29,0.72)';
      ctx.fillRect(0, 0, (from / dur) * W, H);
      ctx.fillRect((to / dur) * W, 0, W, H);
      ctx.fillStyle = '#eceef2';
      for (const s of [from, to]) ctx.fillRect(Math.min(W - 2 * dpr, (s / dur) * W), 0, 2 * dpr, H);
      return;
    }
    for (const c of track.cues) {
      if (c.hotcue === null) continue;
      ctx.fillStyle = cueColor(c);
      ctx.fillRect(Math.min(W - 2 * dpr, (c.startSec / dur) * W), 0, 2 * dpr, wave ? 4 * dpr : 7 * dpr);
    }
  }, [wave, width, track, from, to]);
  return <canvas ref={ref} />;
}
