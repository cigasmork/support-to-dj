import { useEffect, useMemo, useState } from 'react';
import { safeFileName } from '../lib/export';
import { shiftKey } from '../lib/harmony/camelot';
import { decodeTo } from '../lib/stems/client';
import { floatToWav } from '../lib/stems/wav';
import type { StretchRequest, StretchResponse } from '../lib/stretch/worker';
import { KeyChip } from './KeyChip';

const RATE = 44100;
let worker: Worker | undefined;

function runShift(channels: Float32Array[], semitones: number, tempo: number, onProgress: (f: number) => void): Promise<{ channels: Float32Array[]; ms: number }> {
  worker ??= new Worker(new URL('../lib/stretch/worker.ts', import.meta.url), { type: 'module' });
  const w = worker;
  return new Promise((resolve, reject) => {
    w.onmessage = (e: MessageEvent<StretchResponse>) => {
      const m = e.data;
      if (m.type === 'progress') onProgress(m.f);
      else if (m.type === 'done') resolve({ channels: m.channels, ms: m.ms });
      else reject(new Error(m.message));
    };
    w.onerror = (e) => reject(new Error(e.message || '워커 오류'));
    w.postMessage({ channels, opts: { semitones, tempo } } satisfies StretchRequest, channels.map((c) => c.buffer as ArrayBuffer));
  });
}

/** 피치(키)와 템포를 따로 바꿔 WAV로. 하모닉 믹스용 키 맞추기, 셋에 맞춘 BPM 버전 만들기 */
export function ShiftCard({ file, bpm, camelot }: { file: File; bpm?: number; camelot?: string }) {
  const [semi, setSemi] = useState(0);
  const [target, setTarget] = useState<string>(bpm ? String(bpm) : '');
  const [phase, setPhase] = useState<{ kind: 'idle' } | { kind: 'run'; f: number; stage: string } | { kind: 'error'; message: string }>({ kind: 'idle' });
  const [result, setResult] = useState<{ url: string; bytes: Uint8Array; name: string; ms: number } | undefined>();

  useEffect(() => () => result && URL.revokeObjectURL(result.url), [result]);
  useEffect(() => {
    setTarget(bpm ? String(bpm) : '');
    setSemi(0);
    setResult(undefined);
  }, [file, bpm]);

  const tBpm = Number(target);
  const tempo = bpm && tBpm > 0 ? tBpm / bpm : 1;
  const pct = (tempo - 1) * 100;
  const newKey = camelot ? shiftKey(camelot, semi) : undefined;
  const valid = Math.abs(pct) <= 50 && (semi !== 0 || Math.abs(pct) > 0.01);
  const options = useMemo(() => Array.from({ length: 13 }, (_, i) => i - 6), []);

  const make = async () => {
    try {
      setPhase({ kind: 'run', f: 0, stage: '곡 읽는 중' });
      const ch = await decodeTo(file, RATE);
      setPhase({ kind: 'run', f: 0, stage: '바꾸는 중' });
      const r = await runShift(ch, semi, tempo, (f) => setPhase({ kind: 'run', f, stage: '바꾸는 중' }));
      const { bytes } = floatToWav(r.channels, RATE, 24);
      const base = safeFileName(file.name.replace(/\.[^.]+$/, ''));
      const tags = [Math.abs(pct) > 0.01 && bpm ? `${Math.round(tBpm * 100) / 100} BPM` : '', semi ? `${semi > 0 ? '+' : ''}${semi}st${newKey ? ` ${newKey}` : ''}` : ''].filter(Boolean).join(', ');
      setResult({ url: URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'audio/wav' })), bytes, name: `${base} (${tags}).wav`, ms: r.ms });
      setPhase({ kind: 'idle' });
    } catch (e) {
      setPhase({ kind: 'error', message: e instanceof Error ? e.message : String(e) });
    }
  };

  const download = () => {
    if (!result) return;
    const a = document.createElement('a');
    a.href = result.url;
    a.download = result.name;
    a.click();
  };

  return (
    <div className="au-card sh-card">
      <span className="kw-label">피치·템포 바꾸기 (키와 템포를 따로)</span>
      <div className="sh-controls">
        <label className="small">
          키
          <select value={semi} onChange={(e) => setSemi(Number(e.target.value))}>
            {options.map((s) => (
              <option key={s} value={s}>
                {s > 0 ? `+${s}` : s}반음{camelot ? ` → ${shiftKey(camelot, s)}` : ''}
              </option>
            ))}
          </select>
          {camelot && (
            <span className="sh-key">
              <KeyChip camelot={camelot} /> → <KeyChip camelot={newKey} />
            </span>
          )}
        </label>
        <label className="small">
          템포
          <input type="number" step="0.01" min={1} value={target} onChange={(e) => setTarget(e.target.value)} disabled={!bpm} aria-label="목표 BPM" />
          <span className="muted">{bpm ? `BPM (원래 ${bpm}, ${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%)` : 'BPM을 몰라서 템포는 바꿀 수 없어요'}</span>
        </label>
        <button className="btn-acc" onClick={make} disabled={!valid || phase.kind === 'run'}>
          {phase.kind === 'run' ? `${phase.stage} ${Math.round(phase.f * 100)}%` : '만들기'}
        </button>
      </div>
      <p className="muted small au-fine">
        키를 1반음 올리면 카멜롯에서 7칸(+7) 움직여요. 템포는 키를 유지한 채 바꿔요. 위상 보코더(직접 구현)라 많이 바꿀수록(±3반음, ±8% 넘게) 소리가 흐려질 수 있어요.
      </p>
      {phase.kind === 'error' && <p className="status error">{phase.message}</p>}
      {result && (
        <div className="sh-result">
          <audio src={result.url} controls preload="metadata" />
          <button className="ghost sm" onClick={download}>
            WAV 내려받기
          </button>
          <span className="muted small">
            {result.name} · {(result.ms / 1000).toFixed(1)}초
          </span>
        </div>
      )}
    </div>
  );
}
