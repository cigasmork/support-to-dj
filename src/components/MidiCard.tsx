import { useEffect, useRef, useState } from 'react';
import { safeFileName } from '../lib/export';
import { noteName, type NoteEvent } from '../lib/midi/basicpitch';
import { toMidiNotes } from '../lib/midi/client';
import { writeMidi } from '../lib/midi/smf';
import { decodeTo } from '../lib/stems/client';
import { STEM_LABEL } from '../lib/stems/models';
import { SPLEETER_RATE } from '../lib/stems/spleeter';
import { stemsOf } from './StemsCard';

type Source = 'mix' | 'vocals' | 'bass' | 'other';
const SOURCE_STEM: Record<Exclude<Source, 'mix'>, number> = { vocals: 0, bass: 2, other: 3 };
const results = new WeakMap<File, Map<Source, { notes: NoteEvent[]; ms: number }>>();

function save(name: string, data: Uint8Array) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([data as BlobPart], { type: 'audio/midi' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/** 오디오 → MIDI(Spotify basic-pitch). 한 악기씩일 때 가장 정확해서 스템을 고를 수 있게 한다 */
export function MidiCard({ file, bpm }: { file: File; bpm?: number }) {
  const [source, setSource] = useState<Source>('mix');
  const [phase, setPhase] = useState<{ kind: 'idle' } | { kind: 'run'; done: number; total: number } | { kind: 'error'; message: string }>({ kind: 'idle' });
  const [, force] = useState(0);
  const stems = stemsOf(file);
  const res = results.get(file)?.get(source);
  const [playing, setPlaying] = useState(false);
  const ctxRef = useRef<AudioContext | null>(null);

  useEffect(() => () => void ctxRef.current?.close(), []);
  useEffect(() => {
    if (!stems && source !== 'mix') setSource('mix');
  }, [stems, source]);

  const run = async () => {
    setPhase({ kind: 'run', done: 0, total: 1 });
    try {
      let L: Float32Array, R: Float32Array, rate: number;
      if (source === 'mix') {
        [L, R] = await decodeTo(file, SPLEETER_RATE);
        rate = SPLEETER_RATE;
      } else {
        const st = stems!.stems[SOURCE_STEM[source]];
        [L, R, rate] = [st[0], st[1], SPLEETER_RATE];
      }
      const r = await toMidiNotes(L, R, rate, (done, total) => setPhase({ kind: 'run', done, total }));
      const m = results.get(file) ?? new Map();
      m.set(source, r);
      results.set(file, m);
      setPhase({ kind: 'idle' });
      force((n) => n + 1);
    } catch (e) {
      setPhase({ kind: 'error', message: e instanceof Error ? e.message : String(e) });
    }
  };

  const stop = () => {
    ctxRef.current?.close();
    ctxRef.current = null;
    setPlaying(false);
  };
  /** 간단한 소리(삼각파)로 미리 듣기 */
  const play = () => {
    if (!res) return;
    if (playing) return stop();
    const ctx = new AudioContext();
    ctxRef.current = ctx;
    const t0 = ctx.currentTime + 0.1;
    const master = ctx.createGain();
    master.gain.value = 0.15;
    master.connect(ctx.destination);
    let end = 0;
    for (const n of res.notes) {
      const o = ctx.createOscillator();
      o.type = 'triangle';
      o.frequency.value = 440 * Math.pow(2, (n.pitch - 69) / 12);
      const g = ctx.createGain();
      const a = t0 + n.startSec;
      const b = t0 + n.endSec;
      g.gain.setValueAtTime(0, a);
      g.gain.linearRampToValueAtTime(n.amplitude, a + 0.01);
      g.gain.setValueAtTime(n.amplitude, Math.max(a + 0.01, b - 0.03));
      g.gain.linearRampToValueAtTime(0, b);
      o.connect(g).connect(master);
      o.start(a);
      o.stop(b + 0.01);
      end = Math.max(end, b);
    }
    setPlaying(true);
    setTimeout(() => ctxRef.current === ctx && stop(), (end - ctx.currentTime + 0.3) * 1000);
  };

  const base = safeFileName(file.name.replace(/\.[^.]+$/, ''));
  const label = source === 'mix' ? '전체 곡' : STEM_LABEL[source];
  const range = res?.notes.length ? [Math.min(...res.notes.map((n) => n.pitch)), Math.max(...res.notes.map((n) => n.pitch))] : undefined;

  return (
    <div className="au-card mi-card">
      <span className="kw-label">오디오 → MIDI (Spotify basic-pitch · Apache-2.0)</span>
      <div className="gig-actions">
        <label className="small">
          변환할 소리{' '}
          <select value={source} onChange={(e) => setSource(e.target.value as Source)} className="mi-select">
            <option value="mix">전체 곡</option>
            {stems && (
              <>
                <option value="bass">베이스 스템</option>
                <option value="vocals">보컬 스템</option>
                <option value="other">그 밖(신스·피아노) 스템</option>
              </>
            )}
          </select>
        </label>
        <button className="btn-acc" onClick={run} disabled={phase.kind === 'run'}>
          {phase.kind === 'run' ? `바꾸는 중 ${phase.done}/${phase.total}` : res ? '다시 바꾸기' : 'MIDI로 바꾸기'}
        </button>
        <span className="muted small">
          {stems ? '한 악기씩일 때 가장 정확해요(베이스 라인·멜로디).' : '한 악기씩일 때 가장 정확해요. 위에서 스템을 나누면 베이스·보컬·신스를 따로 바꿀 수 있어요.'}
        </span>
      </div>
      {phase.kind === 'error' && <p className="status error">{phase.message}</p>}
      {res && (
        <>
          <p className="small muted mi-sum">
            {label}: 음표 {res.notes.length.toLocaleString()}개{range ? ` · ${noteName(range[0])}~${noteName(range[1])}` : ''} · 변환 {(res.ms / 1000).toFixed(1)}초
            {bpm ? ` · 템포 ${bpm} BPM으로 저장` : ''}
          </p>
          <PianoRoll notes={res.notes} />
          <div className="gig-actions">
            <button className="ghost sm" onClick={play} disabled={!res.notes.length}>
              {playing ? '■ 멈춤' : '▶ 미리 듣기(간단한 소리)'}
            </button>
            <button className="ghost sm" onClick={() => save(`${base} - ${source}.mid`, writeMidi(res.notes, bpm ?? 120, `${base} ${label}`))} disabled={!res.notes.length}>
              .mid 내려받기
            </button>
          </div>
        </>
      )}
    </div>
  );
}

function PianoRoll({ notes }: { notes: NoteEvent[] }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    const ctx = c?.getContext('2d');
    if (!c || !ctx || !notes.length) return;
    const W = (c.width = Math.round(c.clientWidth * (window.devicePixelRatio || 1)));
    const H = (c.height = Math.round(c.clientHeight * (window.devicePixelRatio || 1)));
    ctx.clearRect(0, 0, W, H);
    const lo = Math.min(...notes.map((n) => n.pitch)) - 2;
    const hi = Math.max(...notes.map((n) => n.pitch)) + 2;
    const end = Math.max(...notes.map((n) => n.endSec));
    const rowH = H / (hi - lo + 1);
    // 검은 건반 줄
    for (let p = lo; p <= hi; p++) {
      if ([1, 3, 6, 8, 10].includes(p % 12)) {
        ctx.fillStyle = 'rgba(255,255,255,0.04)';
        ctx.fillRect(0, H - (p - lo + 1) * rowH, W, rowH);
      }
      if (p % 12 === 0) {
        ctx.fillStyle = 'rgba(255,255,255,0.35)';
        ctx.font = `${Math.max(9, Math.min(12, rowH)) * (window.devicePixelRatio || 1)}px monospace`;
        ctx.fillText(noteName(p), 4, H - (p - lo) * rowH - 2);
      }
    }
    for (const n of notes) {
      ctx.fillStyle = `rgba(255,${Math.round(110 + 100 * n.amplitude)},60,${0.45 + 0.55 * n.amplitude})`;
      ctx.fillRect((n.startSec / end) * W, H - (n.pitch - lo + 1) * rowH, Math.max(1, ((n.endSec - n.startSec) / end) * W), Math.max(1, rowH - 1));
    }
  }, [notes]);
  return <canvas ref={ref} className="mi-roll" aria-label="피아노 롤" />;
}
