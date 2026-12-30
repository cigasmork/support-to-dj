import { useCallback, useEffect, useRef, useState } from 'react';
import { beatsBetween, drawBands, fitCanvas } from '../lib/audio/wave-draw';
import type { Waveform } from '../lib/audio/waveform';
import type { Track } from '../lib/library/types';
import { media } from '../lib/media/media';
import { KeyChip } from './KeyChip';
import { ConnectButton } from './MediaPanel';
import { cueColor, useMedia, useWave } from './TrackWave';

const fmt = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
const letter = (n: number) => String.fromCharCode(65 + n);
/** 확대 파형에 보이는 길이: BPM을 알면 8마디, 모르면 16초 */
const zoomSpan = (t: Track) => (t.bpm ? Math.min(32, (32 * 60) / t.bpm) : 16);

/** 고른 곡의 재생 줄: 확대 파형(가운데가 지금 위치), 전체 파형, 핫큐, 재생 */
export function Deck({ track, onClose, onStep }: { track: Track; onClose: () => void; onStep: (d: 1 | -1) => void }) {
  const m = useMedia();
  const wave = useWave(track);
  const has = media.hasFile(track.id);
  const [detail, setDetail] = useState<Waveform>();
  const [src, setSrc] = useState<string>();
  const [error, setError] = useState<string>();
  const [playing, setPlaying] = useState(false);
  const [shown, setShown] = useState(0);
  const audio = useRef<HTMLAudioElement>(null);
  const zoom = useRef<HTMLCanvasElement>(null);
  const full = useRef<HTMLCanvasElement>(null);
  const pos = useRef(0);
  const dur = track.durationSec ?? (wave ? wave.cols * wave.secPerCol : 0);
  const hot = track.cues.filter((c) => c.hotcue !== null).sort((a, b) => a.hotcue! - b.hotcue!);

  // 곡이 바뀌면 처음부터. 목록을 빠르게 넘길 때 곡마다 디코딩하지 않게 잠깐 기다린다
  useEffect(() => {
    pos.current = 0;
    setShown(0);
    setDetail(undefined);
    setError(undefined);
    setPlaying(false);
    if (!has && !m.sample) return;
    let alive = true;
    let url: string | undefined;
    if (has)
      media.fileOf(track.id).then(
        (f) => {
          if (alive && f) setSrc((url = URL.createObjectURL(f)));
        },
        () => alive && setError('파일을 열지 못했어요. 옮기거나 지운 파일일 수 있어요.'),
      );
    const wait = setTimeout(
      () =>
        media.detailOf(track).then(
          (d) => alive && setDetail(d),
          (e) => alive && setError(`파형을 만들지 못했어요(${e instanceof Error ? e.message : e}).`),
        ),
      m.sample ? 0 : 300,
    );
    return () => {
      alive = false;
      clearTimeout(wait);
      setSrc(undefined);
      if (url) URL.revokeObjectURL(url);
    };
  }, [track, has, m.sample]);

  const draw = useCallback(() => {
    const p = pos.current;
    const z = zoom.current && fitCanvas(zoom.current);
    if (z) {
      const { ctx, W, H, dpr } = z;
      const span = zoomSpan(track);
      const start = p - span / 2;
      const x = (sec: number) => ((sec - start) / span) * W;
      if (detail) drawBands(ctx, detail, W, H, { start, span });
      for (const b of beatsBetween(track.beatgrid, start, Math.min(start + span, dur || Infinity))) {
        ctx.fillStyle = b.bar ? 'rgba(255,107,102,0.9)' : 'rgba(255,255,255,0.22)';
        ctx.fillRect(Math.round(x(b.sec)), 0, b.bar ? 1.5 * dpr : dpr, H);
      }
      ctx.font = `700 ${10 * dpr}px "Pretendard Variable", sans-serif`;
      for (const c of track.cues) {
        if (c.hotcue === null || c.startSec < start - span * 0.05 || c.startSec > start + span) continue;
        flag(ctx, x(c.startSec), H, dpr, cueColor(c), letter(c.hotcue));
      }
      ctx.fillStyle = '#fff';
      ctx.fillRect(Math.round(W / 2) - dpr, 0, 2 * dpr, H);
    }
    const o = full.current && fitCanvas(full.current);
    if (o) {
      const { ctx, W, H, dpr } = o;
      const top = 13 * dpr;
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
      const x = (p / dur) * W;
      // 지나간 부분은 어둡게
      ctx.fillStyle = 'rgba(30,33,38,0.62)';
      ctx.fillRect(0, top, x, H - top);
      ctx.font = `700 ${10 * dpr}px "Pretendard Variable", sans-serif`;
      for (const c of track.cues) if (c.hotcue !== null) flag(ctx, (c.startSec / dur) * W, H, dpr, cueColor(c), letter(c.hotcue));
      ctx.fillStyle = '#fff';
      ctx.fillRect(Math.min(W - 2 * dpr, x), 0, 2 * dpr, H);
    }
  }, [track, detail, wave, dur]);

  useEffect(() => {
    draw();
    const ro = new ResizeObserver(draw);
    if (full.current) ro.observe(full.current);
    return () => ro.disconnect();
  }, [draw]);

  useEffect(() => {
    if (!playing) return;
    let id = requestAnimationFrame(function step() {
      pos.current = audio.current?.currentTime ?? pos.current;
      setShown(Math.floor(pos.current));
      draw();
      id = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(id);
  }, [playing, draw]);

  const seek = (sec: number) => {
    pos.current = Math.max(0, Math.min(dur ? dur - 0.05 : sec, sec));
    if (audio.current && src) audio.current.currentTime = pos.current;
    setShown(Math.floor(pos.current));
    draw();
  };
  const toggle = () => {
    const a = audio.current;
    if (!a) return;
    if (!a.paused) return a.pause();
    a.currentTime = pos.current;
    a.play().catch((e) => {
      if (e instanceof DOMException && e.name === 'AbortError') return;
      setError(`이 브라우저는 이 파일(${track.fileType?.toUpperCase() ?? '형식 모름'})을 재생하지 못해요.`);
    });
  };

  const drag = useRef<{ x: number; at: number } | undefined>(undefined);
  const note =
    error ?? (m.sample ? '예시 라이브러리라 소리는 없어요. 파형도 예시로 그린 그림이에요.' : !m.folder?.matched ? '음악 폴더를 연결하면 파형을 보고 들을 수 있어요.' : !has ? '연결한 폴더에서 이 곡의 파일을 찾지 못했어요.' : undefined);

  return (
    <section className="deck" aria-label="고른 곡">
      <div className="deck-head">
        <button className="deck-play" onClick={toggle} disabled={!src} aria-label={playing ? '멈추기' : '재생'}>
          <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden>
            <path d={playing ? 'M4 3h3v10H4zM9 3h3v10H9z' : 'M4 2.5v11l9-5.5z'} fill="currentColor" />
          </svg>
        </button>
        <div className="deck-title">
          <b title={track.title}>{track.title}</b>
          <span className="muted small">{track.artist || '아티스트 없음'}</span>
        </div>
        <span className="deck-time">
          {fmt(shown)} <span className="muted">/ {dur ? fmt(dur) : '–'}</span>
        </span>
        {track.bpm && (
          <span className="deck-bpm">
            {Math.round(track.bpm * 10) / 10} <span className="muted small">BPM</span>
          </span>
        )}
        <KeyChip camelot={track.camelot} />
        <div className="deck-cues" role="group" aria-label="핫큐">
          {hot.map((c) => (
            <button key={c.hotcue} style={{ ['--cue' as string]: cueColor(c) }} onClick={() => seek(c.startSec)} title={`${c.name || `핫큐 ${letter(c.hotcue!)}`} · ${fmt(c.startSec)}`} aria-label={`핫큐 ${letter(c.hotcue!)}, ${fmt(c.startSec)}`}>
              <i aria-hidden>{letter(c.hotcue!)}</i>
              <span>{fmt(c.startSec)}</span>
            </button>
          ))}
        </div>
        <span className="deck-end">
          {track.camelot && (
            <a className="ghost sm" href={`#/keys?${new URLSearchParams({ k: track.camelot, t: track.id, ...(track.bpm ? { bpm: String(Math.round(track.bpm * 10) / 10) } : {}) })}`}>
              다음 곡 찾기
            </a>
          )}
          <button className="icon" onClick={() => onStep(-1)} aria-label="목록의 이전 곡">
            ↑
          </button>
          <button className="icon" onClick={() => onStep(1)} aria-label="목록의 다음 곡">
            ↓
          </button>
          <button className="icon" onClick={onClose} aria-label="재생 줄 닫기">
            ✕
          </button>
        </span>
      </div>
      {(has || m.sample) && (
        <canvas
          ref={zoom}
          className="deck-zoom"
          aria-hidden
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            drag.current = { x: e.clientX, at: pos.current };
          }}
          onPointerMove={(e) => {
            if (drag.current) seek(drag.current.at - ((e.clientX - drag.current.x) / e.currentTarget.clientWidth) * zoomSpan(track));
          }}
          onPointerUp={() => (drag.current = undefined)}
          onPointerCancel={() => (drag.current = undefined)}
        />
      )}
      <canvas
        ref={full}
        className="deck-full"
        role="slider"
        tabIndex={dur ? 0 : -1}
        aria-label="곡 위치"
        aria-valuemin={0}
        aria-valuemax={Math.round(dur)}
        aria-valuenow={shown}
        aria-valuetext={fmt(shown)}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          const r = e.currentTarget.getBoundingClientRect();
          if (dur) seek(((e.clientX - r.left) / r.width) * dur);
        }}
        onPointerMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          if (dur && e.buttons === 1) seek(((e.clientX - r.left) / r.width) * dur);
        }}
        onKeyDown={(e) => {
          const step = { ArrowLeft: -5, ArrowRight: 5, PageDown: -30, PageUp: 30, Home: -Infinity, End: Infinity }[e.key];
          if (step === undefined || !dur) return;
          e.preventDefault();
          seek(step === Infinity ? dur : step === -Infinity ? 0 : pos.current + step);
        }}
      />
      <div className="deck-foot">
        <span className="deck-legend" aria-label="파형 색">
          <i style={{ background: '#3c78ff' }} /> 저음 <i style={{ background: '#ff963c' }} /> 중음 <i style={{ background: '#fff' }} /> 고음
        </span>
        {note && <span role={error ? 'alert' : undefined}>{note}</span>}
        {!error && !m.sample && !m.folder?.matched && <ConnectButton>{m.known ? '폴더 다시 연결' : '음악 폴더 연결'}</ConnectButton>}
      </div>
      <audio
        ref={audio}
        src={src}
        preload="metadata"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
      />
    </section>
  );
}

function flag(ctx: CanvasRenderingContext2D, x: number, H: number, dpr: number, color: string, text: string) {
  ctx.fillStyle = color;
  ctx.fillRect(Math.round(x), 0, 1.5 * dpr, H);
  ctx.fillRect(Math.round(x), 0, 12 * dpr, 12 * dpr);
  ctx.fillStyle = '#0c0e11';
  ctx.fillText(text, Math.round(x) + 2.5 * dpr, 9.5 * dpr);
}
