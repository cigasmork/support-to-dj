import { useEffect, useRef, useState } from 'react';
import { safeFileName } from '../lib/export';
import { decodeForStems, StemSeparator, type StemResult } from '../lib/stems/client';
import { isModelCached, modelMB, SPLEETER_4STEMS, STEM_LABEL } from '../lib/stems/models';
import { SPLEETER_RATE } from '../lib/stems/spleeter';
import { floatToWav } from '../lib/stems/wav';
import { makeZip } from '../lib/zip';

const MODEL = SPLEETER_4STEMS;
let separator: StemSeparator | undefined;
/** 화면을 떠났다 와도 결과가 남도록(파일별). MIDI 변환이 스템을 쓸 수 있게 내보낸다 */
const results = new WeakMap<File, StemResult>();
export const stemsOf = (file: File) => results.get(file);

type Phase = { kind: 'idle' } | { kind: 'download'; f: number } | { kind: 'decode' } | { kind: 'run'; done: number; total: number } | { kind: 'done' } | { kind: 'error'; message: string };

function save(name: string, data: Uint8Array, mime: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([data as BlobPart], { type: mime }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

export function StemsCard({ file, durationSec }: { file: File; durationSec: number }) {
  const [cached, setCached] = useState<boolean>();
  const [phase, setPhase] = useState<Phase>(() => (results.has(file) ? { kind: 'done' } : { kind: 'idle' }));
  const [res, setRes] = useState<StemResult | undefined>(() => results.get(file));
  const [muted, setMuted] = useState<boolean[]>([false, false, false, false]);
  const [playing, setPlaying] = useState(false);
  const player = useRef<{ ctx: AudioContext; gains: GainNode[]; srcs: AudioBufferSourceNode[] } | null>(null);

  useEffect(() => {
    isModelCached(MODEL).then(setCached);
  }, []);
  useEffect(() => {
    setRes(results.get(file));
    setPhase(results.has(file) ? { kind: 'done' } : { kind: 'idle' });
    return () => stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file]);

  const start = async () => {
    try {
      separator ??= new StemSeparator(MODEL);
      if (!cached) setPhase({ kind: 'download', f: 0 });
      await separator.prepare((f) => setPhase({ kind: 'download', f }));
      setCached(true);
      setPhase({ kind: 'decode' });
      const [L, R] = await decodeForStems(file);
      const r = await separator.separate(L, R, (done, total) => setPhase({ kind: 'run', done, total }));
      results.set(file, r);
      setRes(r);
      setPhase({ kind: 'done' });
    } catch (e) {
      setPhase({ kind: 'error', message: e instanceof Error ? e.message : String(e) });
    }
  };

  const cancel = () => {
    separator?.dispose();
    setPhase({ kind: 'idle' });
  };

  const stop = () => {
    const p = player.current;
    if (!p) return;
    p.srcs.forEach((s) => {
      try {
        s.stop();
      } catch {
        /* 이미 멈춤 */
      }
    });
    p.ctx.close();
    player.current = null;
    setPlaying(false);
  };

  const play = () => {
    if (!res) return;
    if (playing) return stop();
    const ctx = new AudioContext({ sampleRate: SPLEETER_RATE });
    const gains: GainNode[] = [];
    const srcs: AudioBufferSourceNode[] = [];
    res.stems.forEach((st, i) => {
      const buf = ctx.createBuffer(2, st[0].length, SPLEETER_RATE);
      buf.copyToChannel(st[0] as Float32Array<ArrayBuffer>, 0);
      buf.copyToChannel(st[1] as Float32Array<ArrayBuffer>, 1);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const g = ctx.createGain();
      g.gain.value = muted[i] ? 0 : 1;
      src.connect(g).connect(ctx.destination);
      gains.push(g);
      srcs.push(src);
    });
    const t = ctx.currentTime + 0.05;
    srcs.forEach((s) => s.start(t));
    srcs[0].onended = () => stop();
    player.current = { ctx, gains, srcs };
    setPlaying(true);
  };

  const toggle = (i: number) => {
    const next = muted.map((m, k) => (k === i ? !m : m));
    setMuted(next);
    player.current?.gains.forEach((g, k) => g.gain.setTargetAtTime(next[k] ? 0 : 1, player.current!.ctx.currentTime, 0.01));
  };

  const base = safeFileName(file.name.replace(/\.[^.]+$/, ''));
  const mixOf = (idx: number[]) => {
    const n = res!.stems[0][0].length;
    const L = new Float32Array(n);
    const R = new Float32Array(n);
    for (const i of idx)
      for (let k = 0; k < n; k++) {
        L[k] += res!.stems[i][0][k];
        R[k] += res!.stems[i][1][k];
      }
    return [L, R];
  };
  const wav = (ch: Float32Array[]) => floatToWav(ch, SPLEETER_RATE, 24).bytes;
  const dlStem = (i: number) => save(`${base} - ${MODEL.stems[i]}.wav`, wav(res!.stems[i]), 'audio/wav');
  const dlInst = () => save(`${base} - instrumental.wav`, wav(mixOf([1, 2, 3])), 'audio/wav');
  const dlZip = () =>
    save(
      `${base} - stems.zip`,
      makeZip([
        ...MODEL.stems.map((s, i) => ({ name: `${base} - ${s}.wav`, data: wav(res!.stems[i]) })),
        { name: `${base} - instrumental.wav`, data: wav(mixOf([1, 2, 3])) },
      ]),
      'application/zip',
    );

  const long = durationSec > 8 * 60;
  return (
    <div className="au-card st-card">
      <span className="kw-label">스템 분리 (보컬 · 드럼 · 베이스 · 그 밖)</span>
      <p className="small muted st-model">
        {MODEL.name} · {modelMB(MODEL)}MB{cached ? ' · 받아 둠' : ''} · {MODEL.license} · 출처 {MODEL.source}
      </p>

      {phase.kind === 'idle' || phase.kind === 'error' ? (
        <div className="gig-actions">
          <button className="btn-acc" onClick={start}>
            {cached ? '스템 나누기' : `모델 받고 스템 나누기 (${modelMB(MODEL)}MB)`}
          </button>
          <span className="muted small">
            처음 한 번만 받고 이 브라우저에 보관해요. 곡은 업로드하지 않아요.
            {long ? ' 8분 넘는 곡은 메모리를 많이 써요(1GB 안팎).' : ''}
          </span>
        </div>
      ) : null}
      {phase.kind === 'error' && <p className="status error">{phase.message}</p>}

      {(phase.kind === 'download' || phase.kind === 'decode' || phase.kind === 'run') && (
        <div className="st-progress">
          <div className="st-bar">
            <span
              style={{
                width: `${Math.round(100 * (phase.kind === 'download' ? phase.f : phase.kind === 'run' ? phase.done / phase.total : 0.02))}%`,
              }}
            />
          </div>
          <span className="small muted">
            {phase.kind === 'download'
              ? `모델 받는 중 ${Math.round(phase.f * 100)}%`
              : phase.kind === 'decode'
                ? '곡 읽는 중…'
                : `나누는 중 ${phase.done}/${phase.total} 조각 (약 12초씩)`}
          </span>
          <button className="link small" onClick={cancel}>
            취소
          </button>
        </div>
      )}

      {phase.kind === 'done' && res && (
        <>
          <p className="small muted">
            {res.backend === 'webgpu' ? 'GPU(WebGPU)' : `CPU(WASM ${res.threads}스레드)`}로 {(res.ms / 1000).toFixed(1)}초 · 44.1kHz 24비트 WAV
          </p>
          <div className="st-mixer">
            <button className="btn-acc" onClick={play}>
              {playing ? '■ 멈춤' : '▶ 미리 듣기'}
            </button>
            {MODEL.stems.map((s, i) => (
              <div key={s} className={`st-row${muted[i] ? ' off' : ''}`}>
                <button className="st-mute" onClick={() => toggle(i)} aria-pressed={!muted[i]}>
                  {muted[i] ? '꺼짐' : '켜짐'}
                </button>
                <b>{STEM_LABEL[s] ?? s}</b>
                <button className="ghost sm" onClick={() => dlStem(i)}>
                  WAV
                </button>
              </div>
            ))}
          </div>
          <div className="gig-actions">
            <span className="muted small">DJ용:</span>
            <button className="ghost sm" onClick={() => dlStem(0)}>
              아카펠라(보컬)
            </button>
            <button className="ghost sm" onClick={dlInst}>
              인스트루멘털(보컬 뺀 나머지)
            </button>
            <button className="ghost sm" onClick={dlZip}>
              전부 ZIP
            </button>
          </div>
          <p className="muted small au-fine">
            Spleeter는 11kHz 위를 따로 나누지 않고 비율대로 나눠요. 네 스템을 다 더하면 원곡과 같아요. 품질은 최신 모델보다 낮을 수 있어요(보컬에 하이햇이 조금 섞이는 등).
          </p>
        </>
      )}
    </div>
  );
}
