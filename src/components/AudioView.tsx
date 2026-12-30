import { tagsFromAnalysis, writeAnalysisTags } from '../lib/audio/tag-write';
import { makeZip } from '../lib/zip';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { compareCues, compareWithTrack, CUE_COLOR, fillFromAnalysis, libraryMatcher, type Comparison } from '../lib/audio/library';
import { DEFAULT_ENERGY_WEIGHTS, energyFrom, SECTION_LABEL, type EnergyWeights } from '../lib/audio/structure';
import { loadEnergyWeights } from '../lib/store/db';
import { ValidationCard } from './ValidationCard';
import type { ExportJob } from '../lib/export/formats';
import { ExportButtons } from './ExportButtons';
import { KeyChip } from './KeyChip';
import { MidiCard } from './MidiCard';
import { ShiftCard } from './ShiftCard';
import { StemsCard } from './StemsCard';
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

function useLibraryIndex(library: ParsedLibrary | undefined) {
  return useMemo(() => libraryMatcher(library), [library]);
}

export function AudioView({ library }: { library: ParsedLibrary | undefined }) {
  const items = useSyncExternalStore(audioSession.subscribe, audioSession.get);
  const [selId, setSelId] = useState<number>();
  const [drag, setDrag] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const dirRef = useRef<HTMLInputElement>(null);
  const findTrack = useLibraryIndex(library);
  const [weights, setWeights] = useState<EnergyWeights>(DEFAULT_ENERGY_WEIGHTS);
  useEffect(() => {
    loadEnergyWeights<EnergyWeights>().then((w) => w && setWeights(w));
  }, []);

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

  // 화면 어디에 떨어뜨려도 받는다
  const addRef = useRef(add);
  addRef.current = add;
  useEffect(() => {
    const over = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes('Files')) return;
      e.preventDefault();
      setDrag(true);
    };
    // 창 밖으로 나갈 때만 relatedTarget이 비어 있다
    const leave = (e: DragEvent) => {
      if (!e.relatedTarget) setDrag(false);
    };
    const drop = (e: DragEvent) => {
      setDrag(false);
      if (!e.dataTransfer?.types.includes('Files')) return;
      e.preventDefault();
      addRef.current(e.dataTransfer.files);
    };
    window.addEventListener('dragover', over);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragover', over);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', drop);
    };
  }, []);

  const sel = items.find((x) => x.id === selId) ?? items.find((x) => x.result);
  const done = items.filter((x) => x.result);
  const pairs = useMemo(
    () =>
      done.flatMap((x) => {
        const track = findTrack(x.file.name, x.result!.durationSec);
        return track ? [{ result: x.result!, track }] : [];
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [items, findTrack],
  );
  const counts = { fake: 0, suspect: 0 };
  for (const x of done) if (x.result!.quality.verdict === 'fake') counts.fake++;
  else if (x.result!.quality.verdict === 'suspect') counts.suspect++;

  const exportCsv = () => {
    const q = (s: string | number | undefined) => `"${String(s ?? '').replace(/"/g, '""')}"`;
    const lines = ['파일,BPM,키,키 신뢰도,코드 진행,에너지(추정),구간,형식,샘플레이트,비트,kbps,길이(초),통합 LUFS,트루 피크 dBTP,LRA,차단 주파수 Hz,절벽,음질 판정,추정 음질,근거'];
    for (const x of done) {
      const r = x.result!;
      lines.push(
        [
          q(r.name),
          r.tempo?.bpm ?? '',
          r.key?.camelot ?? '',
          r.key?.confidence ?? '',
          q(r.chords?.progression.join(' - ') ?? ''),
          r.structure?.energy ?? '',
          q(r.structure?.sections.map((x) => `${x.type}@${x.startBar}`).join(' ') ?? ''),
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

      <div className={`au-drop${drag ? ' over' : ''}`}>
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
            <TagBatchDownload items={done} weights={weights} />
            {library && <FillExport items={done} library={library} findTrack={findTrack} weights={weights} />}
            <button className="link small" onClick={() => audioSession.clear()}>
              목록 비우기
            </button>
          </div>
          <div className="au-table" role="table">
            <div className="au-tr au-th" role="row">
              <span>파일</span>
              <span className="num">BPM · 키</span>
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

      {pairs.length > 0 && <ValidationCard pairs={pairs} weights={weights} onWeights={(w) => setWeights(w ?? DEFAULT_ENERGY_WEIGHTS)} />}

      {sel?.result && <Detail item={sel} track={findTrack(sel.file.name, sel.result.durationSec)} weights={weights} />}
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
      <span className="num au-bk">
        {r?.tempo ? r.tempo.bpm.toFixed(r.tempo.bpm % 1 ? 2 : 0) : r ? '–' : ''}
        {r?.key ? <KeyChip camelot={r.key.camelot} /> : null}
      </span>
      <span className="num">{r ? fmtDb(r.loudness.integrated, '') : ''}</span>
      <span className={`num${r && r.loudness.truePeakDb > -1 ? ' au-hot' : ''}`}>{r ? fmtDb(r.loudness.truePeakDb, '') : ''}</span>
      <span>{r ? <span className={`au-chip ${r.quality.verdict}`}>{VERDICT_LABEL[r.quality.verdict]}</span> : x.error ? <span className="au-chip fake">실패</span> : <span className="au-spin" />}</span>
    </button>
  );
}

function Detail({ item, track, weights }: { item: AudioItem; track?: Track; weights: EnergyWeights }) {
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

      <RhythmCard r={r} track={track} file={item.file} weights={weights} />
      <TagDownload item={item} weights={weights} />
      <StemsCard file={item.file} durationSec={r.durationSec} />
      <MidiCard file={item.file} bpm={r.tempo?.bpm} />
      <ShiftCard file={item.file} bpm={r.tempo?.bpm} camelot={r.key?.camelot} />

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

const BPM_TEXT: Record<Comparison['bpm'], string> = { same: '같음', half: '라이브러리가 절반', double: '라이브러리가 두 배', differs: '다름', missing: '라이브러리에 없음' };
const KEY_TEXT: Record<Comparison['key'], string> = {
  same: '같음',
  relative: '나란한조(장·단조만 다름)',
  adjacent: '인접 키',
  differs: '다름',
  missing: '라이브러리에 없음',
};

function RhythmCard({ r, track, file, weights }: { r: AnalysisResult; track?: Track; file: File; weights: EnergyWeights }) {
  const cmp = track ? compareWithTrack(r, track) : undefined;
  const cueCmp = track ? compareCues(r, track) : undefined;
  const st = r.structure;
  const t = r.tempo;
  const k = r.key;
  const others = t ? t.alternatives.filter((a) => Math.abs(a.bpm - t.bpm) > 1).map((a) => a.bpm.toFixed(1)) : [];
  return (
    <div className="au-card au-rhythm">
      <div className="au-rhythm-top">
        <div className="au-stat">
          <span className="muted small">음원 분석 BPM</span>
          <b className="num">{t ? t.bpm.toFixed(t.bpm % 1 ? 2 : 0) : '–'}</b>
          <span className="small muted">
            {t ? `신뢰도 ${Math.round(t.confidence * 100)}%${t.confidence < 0.3 ? ' · 확인 필요' : ''}` : '판단 불가 · 박을 찾지 못했어요'}
            {others.length ? ` · 다른 후보 ${others.slice(0, 2).join(', ')}` : ''}
          </span>
        </div>
        <div className="au-stat">
          <span className="muted small">음원 분석 키</span>
          <b className="au-key">
            {k ? (
              <>
                <KeyChip camelot={k.camelot} /> {k.name}
              </>
            ) : (
              '–'
            )}
          </b>
          <span className="small muted">
            {k
              ? `신뢰도 ${Math.round(k.confidence * 100)}%${k.confidence < 0.3 ? ' · 확인 필요' : ''}${k.confidence < 0.3 && k.second ? ` · ${k.second}일 수도` : ''}${
                  Math.abs(k.tuningCents) >= 15 ? ` · 튜닝 ${k.tuningCents > 0 ? '+' : ''}${k.tuningCents}센트` : ''
                }`
              : '화성이 부족해서 키를 정하지 못했어요'}
          </span>
        </div>
        {st && (
          <div className="au-stat">
            <span className="muted small">에너지(추정)</span>
            <b className="num">{(st.features ? energyFrom(st.features, weights) : st.energy).toFixed(1)}</b>
            <span className="small muted">
              음량·BPM·박의 빽빽함·고역 밝기로 계산한 1~10
              {track?.energy !== undefined ? ` · 라이브러리 태그 ${track.energy}` : ''}
            </span>
          </div>
        )}
        {cmp && (
          <div className="au-stat">
            <span className="muted small">라이브러리와 비교</span>
            <span className={`small au-cmp ${cmp.bpm}`}>
              라이브러리 BPM {cmp.libBpm ? cmp.libBpm.toFixed(2) : '–'} · {BPM_TEXT[cmp.bpm]}{t && cmp.libBpm && Math.abs(t.bpm - cmp.libBpm) < 1 && cmp.bpm === 'differs' ? ' (1 BPM 미만 차이)' : ''}
            </span>
            {track?.beatgrid.length ? <span className="small muted">라이브러리 그리드: {track.beatgrid.length}개 · 첫 위치 {fmtTime(track.beatgrid[0].startSec)}, BPM {track.beatgrid[0].bpm.toFixed(2)}. 그리드 일치는 별도 확인하세요.</span> : null}
            <span className={`small au-cmp ${cmp.key}`}>
              키 {cmp.libKey ?? '–'} · {KEY_TEXT[cmp.key]}
            </span>
            {cueCmp && (
              <span className={`small au-cmp ${cueCmp.matched === cueCmp.total ? 'same' : cueCmp.matched ? 'adjacent' : 'differs'}`}>
                내 핫큐 {cueCmp.total}개 중 {cueCmp.matched}개가 오토 큐 ±1마디 안
              </span>
            )}
          </div>
        )}
      </div>
      {r.chords && r.chords.progression.length > 0 && (
        <p className="small au-prog">
          <span className="muted">반복되는 코드 진행</span> <b>{r.chords.progression.join(' – ')}</b>{' '}
          <span className="muted">(마디마다 하나, {r.chords.repeats}번 반복)</span>
        </p>
      )}
      <Wave r={r} />
      {st && <CuePads r={r} file={file} />}
      {t && <Wave r={r} zoomBars={16} />}
    </div>
  );
}

/** 오토 큐 패드: 누르면 그 지점부터 재생 */
function CuePads({ r, file }: { r: AnalysisResult; file: File }) {
  const audio = useRef<HTMLAudioElement | null>(null);
  const url = useMemo(() => URL.createObjectURL(file), [file]);
  const [playing, setPlaying] = useState<number | null>(null);
  useEffect(
    () => () => {
      audio.current?.pause();
      URL.revokeObjectURL(url);
    },
    [url],
  );
  const st = r.structure!;
  const play = (slot: number, sec: number) => {
    if (!audio.current) {
      audio.current = new Audio(url);
      audio.current.onended = () => setPlaying(null);
    }
    const a = audio.current;
    if (playing === slot) {
      a.pause();
      setPlaying(null);
      return;
    }
    a.currentTime = sec;
    a.play().catch(() => setPlaying(null));
    setPlaying(slot);
  };
  return (
    <div className="au-pads">
      <div className="au-sections" aria-label="곡 구조">
        {st.sections.map((s) => (
          <span key={s.startBar} className="au-sec" style={{ flexGrow: s.bars, background: CUE_COLOR[s.type] }} title={`${SECTION_LABEL[s.type]} · ${s.bars}마디 · ${fmtTime(s.startSec)}`}>
            {SECTION_LABEL[s.type]}
          </span>
        ))}
      </div>
      <div className="au-padrow">
        {Array.from({ length: 6 }, (_, slot) => {
          const c = st.cues.find((x) => x.slot === slot);
          return (
            <button
              key={slot}
              className={`au-pad${playing === slot ? ' on' : ''}`}
              disabled={!c}
              style={c ? { borderColor: CUE_COLOR[c.type] } : undefined}
              onClick={() => c && play(slot, c.sec)}
              title={c ? `${c.label} · ${c.bar + 1}마디 · ${fmtTime(c.sec)}` : '해당 구간 없음'}
            >
              <b style={c ? { color: CUE_COLOR[c.type] } : undefined}>{String.fromCharCode(65 + slot)}</b>
              <span className="small">{c ? c.label : '–'}</span>
              <span className="small muted num">{c ? `${playing === slot ? '■ ' : ''}${fmtTime(c.sec)}` : ''}</span>
            </button>
          );
        })}
      </div>
      <span className="muted small">패드를 누르면 그 지점부터 재생돼요. 다시 누르면 멈춰요. 구간은 8마디 단위로 음량·킥·고역 변화를 보고 정한 추정이에요.</span>
    </div>
  );
}

/** 3밴드 파형 + 비트그리드(곡 전체면 16마디마다, 확대면 박·마디마다) */
function Wave({ r, zoomBars }: { r: AnalysisResult; zoomBars?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const w = r.waveform;
  const t = r.tempo;
  useEffect(() => {
    const c = ref.current;
    const ctx = c?.getContext('2d');
    if (!c || !ctx) return;
    const W = (c.width = Math.max(1, Math.round(c.clientWidth * (window.devicePixelRatio || 1))));
    const H = (c.height = Math.max(1, Math.round(c.clientHeight * (window.devicePixelRatio || 1))));
    ctx.clearRect(0, 0, W, H);
    const total = w.cols * w.secPerCol;
    const period = t ? 60 / t.bpm : 0;
    const start = zoomBars && t ? Math.max(0, t.downbeatSec - period * 0.5) : 0;
    const span = zoomBars && t ? zoomBars * 4 * period : total;
    const colAt = (sec: number) => Math.floor(sec / w.secPerCol);
    const mid = H / 2;
    const draw = (arr: Uint8Array, color: string, scale: number) => {
      ctx.fillStyle = color;
      for (let x = 0; x < W; x++) {
        const c0 = colAt(start + (x / W) * span);
        const c1 = Math.max(c0, colAt(start + ((x + 1) / W) * span) - 1);
        let v = 0;
        for (let k = c0; k <= c1; k++) v = Math.max(v, arr[k] ?? 0);
        const h = (v / 255) * mid * scale;
        ctx.fillRect(x, mid - h, 1, h * 2);
      }
    };
    draw(w.low, 'rgba(60,120,255,0.9)', 1);
    draw(w.mid, 'rgba(255,150,60,0.85)', 0.85);
    draw(w.high, 'rgba(255,255,255,0.75)', 0.6);
    if (t) {
      const step = zoomBars ? 1 : 64; // 확대: 모든 박, 전체: 16마디마다
      for (let j = Math.ceil((start - t.downbeatSec) / period / step) * step; ; j += step) {
        const sec = t.downbeatSec + j * period;
        if (sec > start + span) break;
        if (sec < start) continue;
        const x = ((sec - start) / span) * W;
        const bar = ((j % 4) + 4) % 4 === 0;
        ctx.fillStyle = bar ? 'rgba(255,90,60,0.95)' : 'rgba(255,255,255,0.28)';
        ctx.fillRect(Math.round(x), 0, bar ? 2 : 1, H);
      }
    }
  }, [w, t, zoomBars]);
  return (
    <div className="au-wave-wrap">
      <span className="muted small">
        {zoomBars ? `앞 ${zoomBars}마디 확대 · 빨강 = 마디 첫 박, 흰 선 = 박` : '곡 전체 · 파랑 저음 / 주황 중음 / 흰색 고음 · 빨간 선 = 16마디마다'}
      </span>
      <canvas ref={ref} className={`au-wave${zoomBars ? ' zoom' : ''}`} aria-label={zoomBars ? '앞부분 파형과 박' : '전체 파형'} />
      {zoomBars && t && r.chords && <ChordStrip r={r} start={Math.max(0, t.downbeatSec - (60 / t.bpm) * 0.5)} span={zoomBars * 4 * (60 / t.bpm)} />}
    </div>
  );
}

/** 라이브러리와 연결된 곡의 빈 BPM·키·비트그리드를 채워 내보내기 */
function FillExport({
  items,
  library,
  findTrack,
  weights,
}: {
  items: AudioItem[];
  library: ParsedLibrary;
  findTrack: (name: string, dur?: number) => Track | undefined;
  weights: EnergyWeights;
}) {
  const [cues, setCues] = useState(true);
  const [energy, setEnergy] = useState(true);
  const fills = useMemo(() => {
    const out: { track: Track; filled: string[] }[] = [];
    for (const x of items) {
      const t = findTrack(x.file.name, x.result!.durationSec);
      if (!t) continue;
      const f = fillFromAnalysis(t, x.result!, { cues, energy, weights });
      if (f.filled.length) out.push(f);
    }
    return out;
  }, [items, findTrack, cues, energy, weights]);
  const linked = items.some((x) => findTrack(x.file.name, x.result!.durationSec));
  if (!linked) return null;
  const job = (): ExportJob => ({
    baseName: '오디오 분석 · 빈 칸 채움',
    playlists: [{ name: '오디오 분석 · BPM·키 채움', trackIds: fills.map((f) => f.track.id) }],
    tracks: new Map(fills.map((f) => [f.track.id, f.track])),
    sourcePlatform: library.platform,
    folder: 'Crate reader',
  });
  return (
    <div className="au-fill">
      <ExportButtons
        job={job}
        platform={library.platform}
        formats={['rekordbox', 'traktor']}
        disabled={!fills.length}
        label={fills.length ? `라이브러리 곡 ${fills.length}개의 빈 칸을 채워서` : '라이브러리 곡에 채울 빈 칸이 없어요'}
      />
      <label className="small">
        <input type="checkbox" checked={cues} onChange={(e) => setCues(e.target.checked)} /> 오토 큐(빈 핫큐 슬롯·구간 메모리 큐)
      </label>
      <label className="small">
        <input type="checkbox" checked={energy} onChange={(e) => setEnergy(e.target.checked)} /> 에너지(코멘트에 "Energy N")
      </label>
    </div>
  );
}

/** 확대 파형 아래 코드 띠 */
function ChordStrip({ r, start, span }: { r: AnalysisResult; start: number; span: number }) {
  const segs = r.chords!.segments.filter((s) => s.endSec > start && s.startSec < start + span);
  return (
    <div className="au-chords" aria-label="코드">
      {segs.map((s) => {
        const a = Math.max(s.startSec, start);
        const b = Math.min(s.endSec, start + span);
        return (
          <span
            key={s.startSec}
            className={`au-chord${s.chord === 'N' ? ' none' : s.chord.endsWith('m') ? ' minor' : ''}`}
            style={{ left: `${((a - start) / span) * 100}%`, width: `${((b - a) / span) * 100}%` }}
            title={`${s.chord === 'N' ? '코드 없음' : s.chord} · ${fmtTime(s.startSec)}~${fmtTime(s.endSec)}`}
          >
            {s.chord === 'N' ? '' : s.chord}
          </span>
        );
      })}
    </div>
  );
}

const tagSupported = (name: string) => /\.(mp3|flac|wav|wave|aif|aiff|aifc)$/i.test(name);
const tagsFor = (item: AudioItem, weights: EnergyWeights) => tagsFromAnalysis(item.result!, weights);

function TagBatchDownload({ items, weights }: { items: AudioItem[]; weights: EnergyWeights }) {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const save = async () => {
    setBusy(true); setStatus('');
    const files: { name: string; data: Uint8Array }[] = [];
    const failures: string[] = [];
    try {
      for (const item of items) {
        const tags = tagsFor(item, weights);
        if (!tagSupported(item.file.name) || (!tags.key && tags.energy === undefined)) {
          failures.push(`${item.file.name}: 지원하지 않거나 저장할 분석 결과가 없습니다.`); continue;
        }
        try {
          const data = writeAnalysisTags(new Uint8Array(await item.file.arrayBuffer()), item.file.name, tags);
          files.push({ name: `${String(files.length + 1).padStart(4, '0')} - ${item.file.name}`, data });
        } catch (e) { failures.push(`${item.file.name}: ${e instanceof Error ? e.message : '저장 실패'}`); }
      }
      if (files.length) {
        const zip = makeZip(files);
        const url = URL.createObjectURL(new Blob([zip as BlobPart], { type: 'application/zip' }));
        const a = document.createElement('a'); a.href = url; a.download = 'crate-reader-tagged.zip'; a.click();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
      }
      setStatus(`${files.length}곡 저장${failures.length ? ` · ${failures.length}곡 제외: ${failures.join(' / ')}` : ''}`);
    } catch (e) { setStatus(e instanceof Error ? e.message : 'ZIP을 만들지 못했습니다.'); }
    finally { setBusy(false); }
  };
  return <div className="au-fill"><button className="ghost sm" onClick={save} disabled={busy || !items.length}>{busy ? '태그 사본 준비 중…' : '분석한 곡 태그 사본 ZIP'}</button>{status && <span className="small" role="status">{status}</span>}</div>;
}

function TagDownload({ item, weights }: { item: AudioItem; weights: EnergyWeights }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const supported = tagSupported(item.file.name);
  const tags = tagsFor(item, weights);
  const { energy } = tags;
  const save = async () => {
    setBusy(true); setError('');
    try {
      const data = writeAnalysisTags(new Uint8Array(await item.file.arrayBuffer()), item.file.name, tags);
      const url = URL.createObjectURL(new Blob([data as BlobPart], { type: item.file.type || 'application/octet-stream' }));
      const a = document.createElement('a'); a.href = url; a.download = item.file.name.replace(/(\.[^.]+)$/, ' - tagged$1'); a.click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (e) { setError(e instanceof Error ? e.message : '태그 저장에 실패했습니다.'); }
    finally { setBusy(false); }
  };
  return <div className="au-card">
    <b>분석 결과를 파일 태그로 저장</b>
    <p className="small muted">키 {tags.key ?? '없음'} · 에너지 {energy ?? '없음'} (1~10, 추정). MP3·FLAC·WAV·AIFF 사본을 내려받습니다. 기존 키와 ENERGY 태그는 분석 결과로 바뀌며 원본은 그대로 유지됩니다. ENERGY는 사용자 태그여서 DJ 앱마다 표시 여부가 다릅니다. 앱에 이미 등록된 곡은 태그를 새로 읽거나 다시 가져와야 할 수 있습니다.</p>
    <button className="ghost sm" onClick={save} disabled={!supported || busy || (!tags.key && energy === undefined)}>{busy ? '파일 준비 중…' : '태그를 넣은 사본 다운로드'}</button>
    {!supported && <span className="small muted"> MP3·FLAC·WAV·AIFF만 지원합니다.</span>}
    {error && <p className="status error">{error}</p>}
  </div>;
}
