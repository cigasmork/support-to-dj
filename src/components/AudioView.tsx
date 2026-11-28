import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { AnalysisResult } from '../lib/audio/analyze';
import { STAGE_LABEL } from '../lib/audio/client';
import { penalties } from '../lib/audio/platforms';
import { VERDICT_LABEL } from '../lib/audio/quality';
import { audioSession, type AudioItem } from '../lib/audio/session';
import { SPEC_COLS, SPEC_ROWS } from '../lib/audio/spectrum';
import { downloadText } from '../lib/export';
import type { ParsedLibrary, Track } from '../lib/library/types';

const ACCEPT = '.wav,.wave,.aif,.aiff,.aifc,.flac,.mp3,.m4a,.aac,.ogg,.opus,.webm,audio/*';
const AUDIO_EXT = /\.(wav|wave|aif|aiff|aifc|flac|mp3|m4a|aac|ogg|opus|webm)$/i;

const fmtDb = (v: number, unit: string) => (Number.isFinite(v) ? `${v.toFixed(1)} ${unit}` : '–');
const fmtTime = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
const khz = (hz: number) => `${(hz / 1000).toFixed(1)}kHz`;

const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\.[a-z0-9]+$/, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/** 파일 이름(또는 "아티스트 - 제목")과 길이(±2초)로 라이브러리 곡 찾기 */
function useLibraryIndex(library: ParsedLibrary | undefined) {
  return useMemo(() => {
    const m = new Map<string, Track[]>();
    for (const t of library?.tracks ?? []) {
      const keys = new Set<string>();
      const base = t.location?.split(/[\\/]/).pop();
      if (base) keys.add(fold(base));
      if (t.artist) keys.add(fold(`${t.artist} - ${t.title}`));
      for (const k of keys) (m.get(k) ?? m.set(k, []).get(k)!).push(t);
    }
    return (name: string, durationSec?: number): Track | undefined => {
      const list = m.get(fold(name)) ?? [];
      return list.find((t) => !durationSec || !t.durationSec || Math.abs(t.durationSec - durationSec) <= 2) ?? undefined;
    };
  }, [library]);
}

export function AudioView({ library }: { library: ParsedLibrary | undefined }) {
  const items = useSyncExternalStore(audioSession.subscribe, audioSession.get);
  const [selId, setSelId] = useState<number>();
  const [drag, setDrag] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const dirRef = useRef<HTMLInputElement>(null);
  const findTrack = useLibraryIndex(library);

  useEffect(() => {
    // 폴더 선택 속성은 React가 모르는 속성이라 직접 붙인다
    dirRef.current?.setAttribute('webkitdirectory', '');
  }, []);

  const add = (list: FileList | File[] | null) => {
    const files = Array.from(list ?? []).filter((f) => AUDIO_EXT.test(f.name));
    if (!files.length) return;
    const ids = audioSession.add(files);
    if (!selId) setSelId(ids[0]);
  };

  const sel = items.find((x) => x.id === selId) ?? items.find((x) => x.result);
  const done = items.filter((x) => x.result);
  const counts = { fake: 0, suspect: 0 };
  for (const x of done) if (x.result!.quality.verdict === 'fake') counts.fake++;
  else if (x.result!.quality.verdict === 'suspect') counts.suspect++;

  const exportCsv = () => {
    const q = (s: string | number | undefined) => `"${String(s ?? '').replace(/"/g, '""')}"`;
    const lines = ['파일,형식,샘플레이트,비트,kbps,길이(초),통합 LUFS,트루 피크 dBTP,LRA,차단 주파수 Hz,절벽,음질 판정,추정 음질,근거'];
    for (const x of done) {
      const r = x.result!;
      lines.push(
        [
          q(r.name),
          q(r.container),
          r.sampleRate,
          r.bits ?? '',
          r.kbps ?? '',
          r.durationSec.toFixed(1),
          Number.isFinite(r.loudness.integrated) ? r.loudness.integrated.toFixed(1) : '',
          Number.isFinite(r.loudness.truePeakDb) ? r.loudness.truePeakDb.toFixed(1) : '',
          r.loudness.lra,
          r.spectrum.cutoffHz,
          r.spectrum.sharp ? '예' : '아니오',
          q(VERDICT_LABEL[r.quality.verdict]),
          q(r.quality.estimate),
          q(r.quality.reasons.join(' ')),
        ].join(','),
      );
    }
    downloadText('오디오 분석.csv', '﻿' + lines.join('\r\n') + '\r\n', 'text/csv');
  };

  return (
    <main className="kw au">
      <section className="kw-head">
        <span className="eyebrow">Audio check</span>
        <h1>음량과 실제 음질 확인</h1>
        <p className="muted">
          음원 파일을 넣으면 통합 음량(LUFS)·트루 피크·음량 범위를 재고, 스펙트럼으로 고역이 잘린 곳을 찾아 "가짜 320"이나 MP3를 바꾼 무손실 파일을 가려내요. 파일은 이
          브라우저 안에서만 분석해요.
        </p>
      </section>

      <div
        className={`au-drop${drag ? ' over' : ''}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          add(e.dataTransfer.files);
        }}
      >
        <b>음원 파일을 끌어다 놓으세요</b>
        <span className="muted small">WAV · AIFF · FLAC · MP3 · M4A · OGG. 여러 개나 폴더째 넣어도 돼요. 한 곡씩 차례로 분석하고, 같은 파일은 저장된 결과를 써요.</span>
        <div className="au-drop-actions">
          <button className="btn-acc" onClick={() => fileRef.current?.click()}>
            파일 고르기
          </button>
          <button className="ghost" onClick={() => dirRef.current?.click()}>
            폴더 고르기
          </button>
        </div>
        <input ref={fileRef} type="file" multiple accept={ACCEPT} hidden onChange={(e) => (add(e.target.files), (e.target.value = ''))} />
        <input ref={dirRef} type="file" multiple hidden onChange={(e) => (add(e.target.files), (e.target.value = ''))} />
      </div>

      {items.length > 0 && (
        <section className="au-list">
          <div className="au-list-head">
            <span className="small">
              <b className="num">{done.length}</b>/{items.length}곡 분석
              {counts.fake ? <span className="au-v fake"> · 가짜 가능성 {counts.fake}</span> : null}
              {counts.suspect ? <span className="au-v suspect"> · 의심 {counts.suspect}</span> : null}
            </span>
            <button className="ghost sm" onClick={exportCsv} disabled={!done.length}>
              결과 CSV
            </button>
            <button className="link small" onClick={() => audioSession.clear()}>
              목록 비우기
            </button>
          </div>
          <div className="au-table" role="table">
            <div className="au-tr au-th" role="row">
              <span>파일</span>
              <span className="num">LUFS</span>
              <span className="num">트루 피크</span>
              <span>음질</span>
            </div>
            {items.map((x) => (
              <Row key={x.id} item={x} on={sel?.id === x.id} onPick={() => setSelId(x.id)} />
            ))}
          </div>
        </section>
      )}

      {sel?.result && <Detail item={sel} track={findTrack(sel.file.name, sel.result.durationSec)} />}
      {sel?.error && (
        <p className="status error">
          {sel.file.name}: {sel.error}
        </p>
      )}
    </main>
  );
}

function Row({ item: x, on, onPick }: { item: AudioItem; on: boolean; onPick: () => void }) {
  const r = x.result;
  return (
    <button className={`au-tr${on ? ' on' : ''}`} role="row" onClick={onPick}>
      <span className="au-name">
        <b>{x.file.name}</b>
        <span className="muted small">
          {r ? `${r.container.toUpperCase()} · ${r.sampleRate / 1000}kHz${r.bits ? ` · ${r.bits}bit` : ''}${!r.lossless && r.kbps ? ` · ${r.kbps}kbps` : ''} · ${fmtTime(r.durationSec)}` : x.error ? '실패' : `${STAGE_LABEL[x.stage]}…`}
          {x.stage === 'cached' ? ' · 저장된 결과' : ''}
        </span>
      </span>
      <span className="num">{r ? fmtDb(r.loudness.integrated, '') : ''}</span>
      <span className={`num${r && r.loudness.truePeakDb > -1 ? ' au-hot' : ''}`}>{r ? fmtDb(r.loudness.truePeakDb, '') : ''}</span>
      <span>{r ? <span className={`au-chip ${r.quality.verdict}`}>{VERDICT_LABEL[r.quality.verdict]}</span> : x.error ? <span className="au-chip fake">실패</span> : <span className="au-spin" />}</span>
    </button>
  );
}

function Detail({ item, track }: { item: AudioItem; track?: Track }) {
  const r = item.result!;
  const L = r.loudness;
  const pen = penalties(L.integrated, L.truePeakDb);
  return (
    <section className="au-detail">
      <div className="au-detail-head">
        <h2>{r.name}</h2>
        <button className="ghost sm" onClick={() => audioSession.reanalyze(item.id)}>
          다시 분석
        </button>
      </div>
      {track && (
        <p className="small au-link">
          라이브러리 곡: <b>{track.artist ? `${track.artist} – ` : ''}{track.title}</b>
          {track.bitrateKbps ? ` · 태그 ${track.bitrateKbps}kbps` : ''}
          {track.fileType ? ` · ${track.fileType.toUpperCase()}` : ''} · <a href="#/gig">Gig check에서 보기 →</a>
        </p>
      )}

      <div className="au-grid">
        <div className="au-card">
          <span className="kw-label">음질</span>
          <div className="au-verdict">
            <span className={`au-chip big ${r.quality.verdict}`}>{VERDICT_LABEL[r.quality.verdict]}</span>
            <span className="small">{r.quality.estimate}</span>
          </div>
          <Spectrogram r={r} />
          <ul className="au-reasons small">
            {r.quality.reasons.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
          <p className="muted small au-fine">
            판정은 인코더가 고역을 자르는 주파수를 바탕으로 한 추정이에요. 마스터링에서 고역을 일부러 자른 곡이나, 원래 고역이 거의 없는 곡은 틀릴 수 있어요.
          </p>
        </div>

        <div className="au-card">
          <span className="kw-label">음량 (ITU-R BS.1770 / EBU R128)</span>
          <div className="au-stats">
            <Stat label="통합 음량" value={fmtDb(L.integrated, 'LUFS')} />
            <Stat label="트루 피크" value={fmtDb(L.truePeakDb, 'dBTP')} warn={L.truePeakDb > -1} sub={L.truePeakDb > -1 ? '−1 dBTP 넘음: 손실 압축 때 찌그러질 수 있음' : undefined} />
            <Stat label="음량 범위" value={`${L.lra.toFixed(1)} LU`} sub={L.lra < 4 ? '압축이 강한 편' : undefined} />
            <Stat label="단기 최대" value={fmtDb(L.shortTermMax, 'LUFS')} />
          </div>
          <LoudnessChart r={r} />
          <table className="au-pen">
            <thead>
              <tr>
                <th>플랫폼</th>
                <th className="num">목표</th>
                <th className="num">재생 시 변화</th>
              </tr>
            </thead>
            <tbody>
              {pen.map((p) => (
                <tr key={p.platform.name}>
                  <td>
                    {p.platform.name}
                    {!p.platform.official && <span className="muted small"> · 비공식</span>}
                  </td>
                  <td className="num">{p.platform.target}</td>
                  <td className={`num ${p.gainDb < 0 ? 'dn' : p.gainDb > 0 ? 'up' : ''}`}>
                    {p.gainDb > 0 ? '+' : ''}
                    {p.gainDb.toFixed(1)} dB
                    {p.limitedDb ? <span className="muted small au-pen-note">피크 여유 때문에 {p.limitedDb.toFixed(1)}dB 덜 올림</span> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted small au-fine">
            공식 수치는 Spotify(−14 LUFS)뿐이고 나머지는 알려진 값이에요. DJ 셋에서는 곡끼리 음량 차이가 더 중요해요: 라이브러리의 다른 곡과 비교해 보세요.
          </p>
        </div>
      </div>
    </section>
  );
}

function Stat({ label, value, sub, warn }: { label: string; value: string; sub?: string; warn?: boolean }) {
  return (
    <div className={`au-stat${warn ? ' warn' : ''}`}>
      <span className="muted small">{label}</span>
      <b className="num">{value}</b>
      {sub && <span className="small au-sub">{sub}</span>}
    </div>
  );
}

/** 스펙트로그램: 아래가 저음, 위가 고음. 차단 주파수에 선을 긋는다. */
function Spectrogram({ r }: { r: AnalysisResult }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    const img = ctx.createImageData(SPEC_COLS, SPEC_ROWS);
    const s = r.spectrum.spectrogram;
    for (let x = 0; x < SPEC_COLS; x++) {
      for (let row = 0; row < SPEC_ROWS; row++) {
        const v = s[x * SPEC_ROWS + row] / 255;
        const y = SPEC_ROWS - 1 - row;
        const o = (y * SPEC_COLS + x) * 4;
        // 검정 → 보라 → 주황 → 노랑
        img.data[o] = Math.round(255 * Math.min(1, v * 1.6));
        img.data[o + 1] = Math.round(255 * Math.max(0, v - 0.45) * 1.8);
        img.data[o + 2] = Math.round(255 * Math.max(0, Math.min(1, v < 0.4 ? v * 1.4 : 0.56 - (v - 0.4))));
        img.data[o + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }, [r]);
  const ny = r.spectrum.nyquist;
  const cutY = (1 - r.spectrum.cutoffHz / ny) * 100;
  const ticks = [5000, 10000, 15000, 20000].filter((f) => f < ny);
  return (
    <div className="au-spec">
      <canvas ref={ref} width={SPEC_COLS} height={SPEC_ROWS} aria-label="스펙트로그램" />
      {ticks.map((f) => (
        <span key={f} className="au-tick" style={{ top: `${(1 - f / ny) * 100}%` }}>
          {f / 1000}k
        </span>
      ))}
      <span className={`au-cut${r.spectrum.sharp ? ' sharp' : ''}`} style={{ top: `${cutY}%` }}>
        <span>
          {r.spectrum.sharp ? '절벽' : '끝'} {khz(r.spectrum.cutoffHz)}
          {r.spectrum.sharp ? ` · ${r.spectrum.dropDb}dB` : ''}
        </span>
      </span>
    </div>
  );
}

/** 단기 음량(3초) 곡선과 통합 음량, −14 LUFS 기준선 */
function LoudnessChart({ r }: { r: AnalysisResult }) {
  const v = r.loudness.shortTerm;
  if (v.length < 2) return null;
  const W = 600;
  const H = 120;
  const lo = -40;
  const hi = 0;
  const y = (db: number) => H - ((Math.max(lo, Math.min(hi, db)) - lo) / (hi - lo)) * H;
  const pts = v.map((d, i) => `${((i / (v.length - 1)) * W).toFixed(1)},${y(d).toFixed(1)}`).join(' ');
  const I = r.loudness.integrated;
  return (
    <svg className="au-chart" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label="단기 음량 곡선">
      {[-10, -20, -30].map((d) => (
        <line key={d} x1="0" x2={W} y1={y(d)} y2={y(d)} className="grid" />
      ))}
      <line x1="0" x2={W} y1={y(-14)} y2={y(-14)} className="ref" />
      {Number.isFinite(I) && <line x1="0" x2={W} y1={y(I)} y2={y(I)} className="int" />}
      <polyline points={pts} className="st" />
      <text x="4" y={y(-14) - 3} className="lbl">
        −14
      </text>
      {Number.isFinite(I) && (
        <text x={W - 4} y={y(I) - 3} className="lbl int-l" textAnchor="end">
          통합 {I.toFixed(1)}
        </text>
      )}
    </svg>
  );
}
