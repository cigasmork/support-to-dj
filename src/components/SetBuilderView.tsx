import { Fragment, useEffect, useMemo, useState } from 'react';
import { downloadText, safeFileName } from '../lib/export';
import type { ExportJob } from '../lib/export/formats';
import { ExportButtons } from './ExportButtons';
import { FAMILIES, genreFamily, type FamilyId } from '../lib/genre/families';
import { computeEnergies, energyLabel } from '../lib/harmony/energy';
import type { ParsedLibrary, Track } from '../lib/library/types';
import { alternativesFor, type SetResult } from '../lib/set/build';
import { useSetBuild } from '../lib/set/client';
import { decodePoints, encodePoints, PRESET_ORDER, PRESETS, presetPoints, type CurvePoint, type PresetId } from '../lib/set/curve';
import { describeTransition, TEMPO_LABEL } from '../lib/set/transition';
import { setTimeline, transitionCues, type TransitionPlan } from '../lib/set/cues';
import type { WireOptions } from '../lib/set/worker';
import { EmptyLibrary } from './common';
import { CurveEditor } from './CurveEditor';
import { KeyChip } from './KeyChip';
import { TrackSearch } from './TrackSearch';
import { TrackWave } from './TrackWave';

const LENGTHS = [30, 60, 90, 120];

interface SbState {
  minutes: number;
  preset: PresetId | 'custom';
  points: CurvePoint[];
  seed: number;
  bold: boolean;
  families: FamilyId[];
  playlistId?: string;
  bpmLo?: number;
  bpmHi?: number;
  locked: Record<string, string>;
  excluded: string[];
}

const DEFAULT: SbState = { minutes: 60, preset: 'build', points: presetPoints('build'), seed: 1, bold: false, families: [], locked: {}, excluded: [] };
let lastState: SbState | undefined;

function readHash(): SbState {
  const q = location.hash.split('?')[1];
  if (!q) return lastState ?? DEFAULT;
  const p = new URLSearchParams(q);
  const json = <T,>(k: string, fallback: T): T => {
    try {
      return p.get(k) ? (JSON.parse(p.get(k)!) as T) : fallback;
    } catch {
      return fallback;
    }
  };
  const preset = p.get('shape') as PresetId | 'custom' | null;
  const points = decodePoints(p.get('c')) ?? (preset && preset !== 'custom' && PRESETS[preset] ? presetPoints(preset) : DEFAULT.points);
  const min = Number(p.get('min'));
  return {
    minutes: min >= 10 && min <= 480 ? min : DEFAULT.minutes,
    preset: preset && (preset === 'custom' || PRESETS[preset]) ? preset : 'custom',
    points,
    seed: Number(p.get('seed')) || 1,
    bold: p.get('bold') === '1',
    families: (p.get('g') ?? '').split(',').filter((f): f is FamilyId => f in FAMILIES),
    playlistId: p.get('pl') ?? undefined,
    bpmLo: Number(p.get('lo')) || undefined,
    bpmHi: Number(p.get('hi')) || undefined,
    locked: json<Record<string, string>>('lock', {}),
    excluded: json<string[]>('ex', []),
  };
}

function writeHash(s: SbState) {
  const p = new URLSearchParams();
  p.set('min', String(s.minutes));
  p.set('shape', s.preset);
  if (s.preset === 'custom') p.set('c', encodePoints(s.points));
  if (s.seed !== 1) p.set('seed', String(s.seed));
  if (s.bold) p.set('bold', '1');
  if (s.families.length) p.set('g', s.families.join(','));
  if (s.playlistId) p.set('pl', s.playlistId);
  if (s.bpmLo) p.set('lo', String(s.bpmLo));
  if (s.bpmHi) p.set('hi', String(s.bpmHi));
  if (Object.keys(s.locked).length) p.set('lock', JSON.stringify(s.locked));
  if (s.excluded.length) p.set('ex', JSON.stringify(s.excluded));
  history.replaceState(null, '', `#/set?${p.toString()}`);
  lastState = s;
}

const fmtTime = (sec: number) => {
  const s = Math.round(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}` : `${m}:${String(s % 60).padStart(2, '0')}`;
};
const fmtBpm = (b: number) => (Math.round(b * 10) / 10).toString();

export function SetBuilderView({ library, onLoadSample }: { library?: ParsedLibrary; onLoadSample: () => void }) {
  const [s, setS] = useState<SbState>(readHash);
  const set = (patch: Partial<SbState>) => setS((prev) => ({ ...prev, ...patch }));
  const [altFor, setAltFor] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);
  // 좁은 화면에서만 쓰는 설정 접기(넓은 화면에서는 왼쪽에 늘 보인다)
  const [settingsOpen, setSettingsOpen] = useState(false);
  // 내보낼 때 곡 사이 전환 지점을 메모리 큐로 넣을지(Rekordbox·Traktor)
  const [withCues, setWithCues] = useState(true);
  useEffect(() => writeHash(s), [s]);

  const tracks = library?.tracks;
  const byId = useMemo(() => new Map((tracks ?? []).map((t) => [t.id, t])), [tracks]);
  const energies = useMemo(() => (tracks ? computeEnergies(tracks) : undefined), [tracks]);
  const playlist = library?.playlists.find((p) => p.id === s.playlistId);

  // 라이브러리에 있는 장르군(곡 수 순)
  const famCounts = useMemo(() => {
    const m = new Map<FamilyId, number>();
    for (const t of tracks ?? []) {
      if (!t.bpm || !t.camelot) continue;
      const f = genreFamily(t.genre)?.id;
      if (f) m.set(f, (m.get(f) ?? 0) + 1);
    }
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [tracks]);

  const opts: WireOptions | undefined = tracks
    ? {
        minutes: s.minutes,
        curve: s.points,
        seed: s.seed,
        bold: s.bold,
        families: s.families,
        poolIds: playlist?.trackIds,
        bpmRange: s.bpmLo && s.bpmHi && s.bpmHi > s.bpmLo ? [s.bpmLo, s.bpmHi] : undefined,
        locked: Object.fromEntries(Object.entries(s.locked).map(([k, v]) => [Number(k), v])),
        excluded: s.excluded,
      }
    : undefined;
  const build = useSetBuild(tracks, opts);
  const result: SetResult | undefined = build.status === 'done' ? build.result : build.status === 'building' ? build.previous : undefined;
  const cuePlan = useMemo(() => transitionCues((result?.slots ?? []).map((x) => x.track)), [result]);

  if (!library || !tracks) {
    return (
      <main className="sb">
        <Head />
        <EmptyLibrary message="라이브러리를 넣으면 내 곡으로 셋을 만들어요." onLoadSample={onLoadSample} />
      </main>
    );
  }

  const slots = result?.slots ?? [];
  const [eLo, eHi] = result?.energyRange ?? [1, 10];
  const dots = slots.map((sl, i) => ({
    x: slots.length > 1 ? i / (slots.length - 1) : 0,
    e: Math.max(0, Math.min(1, (sl.energy.value - eLo) / Math.max(1, eHi - eLo))),
    label: `${i + 1}. ${sl.track.title} · 에너지 ${sl.energy.estimated ? '~' : ''}${sl.energy.value.toFixed(1)} (목표 ${sl.target.energy.toFixed(1)}) · ${fmtBpm(sl.track.bpm!)} BPM`,
    estimated: sl.energy.estimated,
  }));
  const segNames = s.families.length > 1 ? s.families.map((f) => FAMILIES[f].label) : undefined;
  const lockKeyOf = (i: number) => (i === slots.length - 1 && s.locked['-1'] === slots[i]?.track.id ? '-1' : String(i));

  const toggleLock = (i: number) => {
    const k = lockKeyOf(i);
    const next = { ...s.locked };
    if (next[k]) delete next[k];
    else next[String(i)] = slots[i].track.id;
    set({ locked: next });
  };
  const exclude = (i: number) => {
    const id = slots[i].track.id;
    const locked = Object.fromEntries(Object.entries(s.locked).filter(([, v]) => v !== id));
    set({ excluded: [...s.excluded, id], locked });
    setAltFor(null);
  };
  const replace = (i: number, t: Track) => {
    set({ locked: { ...s.locked, [String(i)]: t.id } });
    setAltFor(null);
  };
  const pickPreset = (id: PresetId) => set({ preset: id, points: presetPoints(id) });

  const setName = `Set ${s.minutes}분 ${s.preset === 'custom' ? '직접 그린 곡선' : PRESETS[s.preset].label}`;
  const exportJob = (): ExportJob => ({
    baseName: setName,
    playlists: [{ name: setName, trackIds: slots.map((x) => x.track.id) }],
    tracks: withCues ? new Map([...byId, ...cuePlan.tracks]) : byId,
    sourcePlatform: library.platform,
    folder: 'Set builder',
  });
  const starts = setTimeline(
    slots.map((x) => x.track),
    cuePlan.plans,
    result?.avgTrackSec ?? 360,
  );
  const copyList = async () => {
    const text = slots
      .map((x, i) => `${String(i + 1).padStart(2, '0')}. ${fmtTime(starts[i])}  ${x.track.artist ? `${x.track.artist} – ` : ''}${x.track.title}  [${x.track.camelot} · ${fmtBpm(x.track.bpm!)}]`)
      .join('\n');
    try {
      await navigator.clipboard.writeText(`${setName}\n${text}\n`);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      downloadText(`${safeFileName(setName)}.txt`, `${setName}\n${text}\n`);
    }
  };

  const lockedTrack = (k: string) => (s.locked[k] ? byId.get(s.locked[k]) : undefined);

  return (
    <main className="sb">
      <Head />

      <div className="sb-panes">
        <button className="ghost sb-toggle" aria-expanded={settingsOpen} aria-controls="sb-settings" onClick={() => setSettingsOpen((v) => !v)}>
          <span>
            설정 · {s.minutes}분 · {s.preset === 'custom' ? '직접 그림' : PRESETS[s.preset].label} · {s.bold ? '과감' : '안전'}
          </span>
          <span className="muted">{settingsOpen ? '접기' : '바꾸기'}</span>
        </button>
        <div id="sb-settings" className={`sb-settings${settingsOpen ? ' open' : ''}`}>
          <section className="sb-controls">
            <div className="sb-ctl">
              <span>목표 플레이타임</span>
              <div className="seg-btns">
                {LENGTHS.map((m) => (
                  <button key={m} className={s.minutes === m ? 'on' : ''} onClick={() => set({ minutes: m })}>
                    {m}분
                  </button>
                ))}
              </div>
              <small className="muted">각 곡을 65%씩 재생한다고 가정한 예상 시간이에요.</small>
            </div>
            <div className="sb-ctl">
              <span>에너지 곡선</span>
              <div className="seg-btns">
                {PRESET_ORDER.map((id) => (
                  <button key={id} className={s.preset === id ? 'on' : ''} onClick={() => pickPreset(id)} title={PRESETS[id].hint}>
                    {PRESETS[id].label}
                  </button>
                ))}
                {s.preset === 'custom' && <button className="on">직접 그림</button>}
              </div>
            </div>
            <div className="sb-ctl">
              <span>키 이동</span>
              <div className="seg-btns">
                <button className={!s.bold ? 'on' : ''} onClick={() => set({ bold: false })} title="블렌드 가능한 이동(같은 키, ±1, 장↔단) 위주">
                  안전
                </button>
                <button className={s.bold ? 'on' : ''} onClick={() => set({ bold: true })} title="올라가는 구간에서 +2·+7·대각선, 내려가는 구간에서 −2도 적극적으로">
                  과감
                </button>
              </div>
            </div>
            <label className="sb-ctl">
              <span>대상</span>
              <select value={s.playlistId ?? ''} onChange={(e) => set({ playlistId: e.target.value || undefined, locked: {}, excluded: [] })}>
                <option value="">전체 라이브러리 ({tracks.length.toLocaleString()}곡)</option>
                {library.playlists.map((p) => (
                  <option key={p.id} value={p.id}>
                    {[...p.path, p.name].join(' / ')} ({p.trackIds.length})
                  </option>
                ))}
              </select>
            </label>
            <div className="sb-ctl">
              <span>BPM 범위 {result?.bpmRanges.length === 1 && !(s.bpmLo && s.bpmHi) ? <em className="muted">자동 {fmtBpm(result.bpmRanges[0][0])}–{fmtBpm(result.bpmRanges[0][1])}</em> : null}</span>
              <div className="bpm-range">
                <input inputMode="decimal" placeholder="최저" aria-label="최저 BPM" value={s.bpmLo ?? ''} onChange={(e) => set({ bpmLo: Number(e.target.value) || undefined })} />
                <span>–</span>
                <input inputMode="decimal" placeholder="최고" aria-label="최고 BPM" value={s.bpmHi ?? ''} onChange={(e) => set({ bpmHi: Number(e.target.value) || undefined })} />
              </div>
            </div>
          </section>

          <section className="sb-ends">
            {(['0', '-1'] as const).map((k) => {
              const t = lockedTrack(k);
              return (
                <div key={k} className="sb-end">
                  <span className="kw-label">{k === '0' ? '시작 곡' : '마지막 곡'}</span>
                  {t ? (
                    <div className="now-track">
                      <KeyChip camelot={t.camelot} />
                      <div>
                        <b>{t.title}</b>
                        <span className="muted small">
                          {t.artist} · {t.bpm ? fmtBpm(t.bpm) : '–'} BPM
                        </span>
                      </div>
                      <button
                        className="x"
                        aria-label="고정 풀기"
                        onClick={() => {
                          const next = { ...s.locked };
                          delete next[k];
                          set({ locked: next });
                        }}
                      >
                        ×
                      </button>
                    </div>
                  ) : (
                    <TrackSearch
                      tracks={playlist ? playlist.trackIds.map((id) => byId.get(id)!).filter(Boolean) : tracks}
                      placeholder={k === '0' ? '이 곡으로 시작 (선택)' : '이 곡으로 끝 (선택)'}
                      disabledReason={(x) => (!x.camelot ? '키 없음' : !x.bpm ? 'BPM 없음' : s.excluded.includes(x.id) ? '제외함' : undefined)}
                      onPick={(x) => set({ locked: { ...s.locked, [k]: x.id } })}
                    />
                  )}
                </div>
              );
            })}
          </section>

          <section className="sb-genres">
            <span className="kw-label">장르</span>
            <div className="genre-chips">
              <button className={!s.families.length ? 'on' : ''} onClick={() => set({ families: [] })}>
                전체
              </button>
              {famCounts.map(([f, n]) => {
                const idx = s.families.indexOf(f);
                return (
                  <button
                    key={f}
                    className={idx >= 0 ? 'on' : ''}
                    onClick={() => set({ families: idx >= 0 ? s.families.filter((x) => x !== f) : [...s.families, f] })}
                  >
                    {idx >= 0 && s.families.length > 1 ? <b>{idx + 1}</b> : null}
                    {FAMILIES[f].label} <span className="muted">{n}</span>
                  </button>
                );
              })}
            </div>
            <p className="muted small">
              {s.families.length > 1
                ? `장르 여정: ${s.families.map((f) => FAMILIES[f].label).join(' → ')} 순서로 구간을 나눠요. 장르가 바뀌는 곳에는 템포가 이어지는 곡을 둬요.`
                : s.families.length === 1
                  ? `${FAMILIES[s.families[0]].label}만 써요. 하나 더 고르면 장르 여정이 돼요.`
                  : '장르를 하나 고르면 그 장르만, 여러 개를 순서대로 고르면 장르 여정이 돼요.'}
            </p>
          </section>

          <label className="sb-cues small">
            <input type="checkbox" checked={withCues} onChange={(e) => setWithCues(e.target.checked)} /> 내보낼 때 전환 큐 넣기
            <span className="muted">
              {' '}
              · Rekordbox XML·Traktor NML에 곡 사이 아웃/인 지점을 메모리 큐("SB …")로 넣어요({cuePlan.added}개). 비트그리드로 계산한 8마디 단위 추정이라 DJ 앱에서 한 번
              들어 보세요. 핫큐는 건드리지 않아요.
            </span>
          </label>
        </div>

        <div className="sb-result">
          <section className="sb-bar" aria-label="만든 셋">
            {result ? (
              <ul className="lib-sum" aria-label="요약">
                <li title={result.poolSize ? `${result.poolSize.toLocaleString()}곡 중에서 골랐어요` : undefined}>
                  <b>{slots.length}곡</b>
                </li>
                <li title="곡의 65%씩 튼다고 가정한 예상 길이">
                  <b>{fmtTime(result.totalSec)}</b>
                </li>
                <li className={result.clashes ? 'warn' : ''}>
                  키 충돌 <b>{result.clashes}</b>
                </li>
                <li className={result.bigJumps ? 'warn' : ''} title="템포를 6% 넘게 옮겨야 하는 곳">
                  큰 템포 점프 <b>{result.bigJumps}</b>
                </li>
                <li title="에너지 1~10 기준, 목표와의 평균 차이">
                  곡선 오차 <b>{result.energyError.toFixed(1)}</b>
                </li>
              </ul>
            ) : (
              <p className="muted small">{build.status === 'error' ? build.message : '만드는 중…'}</p>
            )}
            <div className="sb-actions">
              <button className="btn-acc sm" onClick={() => set({ seed: s.seed + 1 })} disabled={build.status === 'building'}>
                {build.status === 'building' ? '만드는 중…' : '다시 뽑기'}
              </button>
              <button className="ghost sm" onClick={copyList} disabled={!slots.length}>
                {copied ? '복사했어요 ✓' : '트랙리스트 복사'}
              </button>
              <ExportButtons job={exportJob} platform={library.platform} disabled={!slots.length} />
            </div>
          </section>

          <section className="sb-curve">
            <CurveEditor points={s.points} onCommit={(p) => set({ points: p, preset: 'custom' })} dots={dots} segments={segNames} />
            <p className="muted small">
              선 = 목표 에너지 · 점 = 고른 곡의 실제 에너지(흐린 점은 장르·BPM으로 추정한 값). 큰 점을 위아래로 끌면 곡선이 바뀌어요.
            </p>
          </section>

          {(result?.warnings.length || s.excluded.length > 0) && (
            <section className="notes">
              {result?.warnings.map((w) => <p key={w}>{w}</p>)}
              {s.excluded.length > 0 && (
                <p>
                  이번 셋에서 뺀 곡 {s.excluded.length}개 ·{' '}
                  <button className="link" onClick={() => set({ excluded: [] })}>
                    모두 되돌리기
                  </button>
                </p>
              )}
            </section>
          )}

          <ol className={`set-list${build.status === 'building' ? ' stale' : ''}`}>
            {slots.map((sl, i) => {
              const t = sl.track;
              const tr = i > 0 ? describeTransition(slots[i - 1].track, t) : undefined;
              const cp = i > 0 ? cuePlan.plans[i - 1] : undefined;
              const newSeg = i > 0 && sl.segment !== slots[i - 1].segment;
              return (
                <Fragment key={`${i}-${t.id}`}>
                  {newSeg && segNames && <li className="seg-sep">→ {segNames[sl.segment]}</li>}
                  {tr && (
                    <li className={`trans ${tr.clash ? 'clash' : ''} ${tr.bigJump ? 'jump' : ''}`}>
                      <span className={`trans-tempo t-${tr.tempo}`}>{TEMPO_LABEL[tr.tempo]}</span>
                      <span className={`trans-key ${tr.move?.technique ?? ''}`}>{tr.keyText}</span>
                      <span className="trans-text muted">{tr.tempoText}</span>
                      {cp && (
                        <span className="trans-cue small">
                          {cp.skipped
                            ? `전환 큐 없음: ${cp.skipped}`
                            : `앞 곡 ${fmtTime(cp.outSec!)}부터 ${cp.tempo === 'echo' ? '에코 아웃' : cp.tempo === 'ride' ? '8마디 루프' : `${cp.bars}마디 겹침`} → 다음 곡 ${fmtTime(cp.inSec!)}에 넣기`}
                        </span>
                      )}
                    </li>
                  )}
                  <li className={`set-row${sl.locked ? ' locked' : ''}`}>
                    <span className="set-n">{i + 1}</span>
                    <span className="set-time num muted">{fmtTime(starts[i])}</span>
                    <KeyChip camelot={t.camelot} />
                    <div className="set-title">
                      <b title={t.location}>
                        {t.title}
                        {t.mix && t.mix !== 'Original Mix' ? <span className="muted"> ({t.mix})</span> : null}
                      </b>
                      <span className="muted small">
                        {t.artist || '아티스트 없음'}
                        {t.genre ? ` · ${t.genre}` : ''} · 에너지 {sl.energy.estimated ? '약 ' : ''}E{Math.round(sl.energy.value)}
                      </span>
                    </div>
                    <span className="set-bpm num">
                      {fmtBpm(t.bpm!)}
                      <small className="muted">목표 {fmtBpm(sl.target.bpm)}</small>
                    </span>
                    <span className="set-energy num" title={sl.energy.estimated ? '장르·BPM으로 추정한 에너지' : '태그된 에너지'}>
                      <span className="ebar">
                        <i style={{ width: `${sl.energy.value * 10}%` }} />
                        <s style={{ left: `${sl.target.energy * 10}%` }} />
                      </span>
                      {energyLabel(sl.energy)}
                    </span>
                    <TrackWave track={t} mix={playedRange(cuePlan.plans, i, t)} />
                    <span className="set-btns">
                      <button className={`icon${sl.locked ? ' on' : ''}`} onClick={() => toggleLock(i)} aria-pressed={sl.locked} aria-label={`${t.title} 이 자리에 고정`} title={sl.locked ? '고정 풀기' : '이 자리에 고정(다시 뽑아도 유지)'}>
                        {sl.locked ? '🔒' : '🔓'}
                      </button>
                      <button className={`ghost sm${altFor === i ? ' on' : ''}`} onClick={() => setAltFor(altFor === i ? null : i)}>
                        바꾸기
                      </button>
                      <button className="ghost sm" onClick={() => exclude(i)} title="이번 셋에서 빼고 다시 만들기">
                        빼기
                      </button>
                    </span>
                  </li>
                  {altFor === i && result && (
                    <li className="alts">
                      <span className="muted small">앞뒤 곡과 잘 맞는 대안</span>
                      {alternativesFor(tracks, result, i, { bold: s.bold, excluded: s.excluded, poolIds: playlist?.trackIds, families: s.families, energies }).map(
                        (a) => (
                          <button key={a.track.id} className="alt" onClick={() => replace(i, a.track)}>
                            <KeyChip camelot={a.track.camelot} />
                            <span className="alt-title">
                              {a.track.title} <span className="muted">· {a.track.artist}</span>
                            </span>
                            <span className="num muted small">{fmtBpm(a.track.bpm!)}</span>
                            <span className="alt-go">이걸로</span>
                          </button>
                        ),
                      )}
                    </li>
                  )}
                </Fragment>
              );
            })}
          </ol>
        </div>
      </div>
    </main>
  );
}

/** 이 셋에서 트는 구간: 앞 곡과 섞기 시작하는 곳부터 다음 곡과 섞기를 마치는 곳까지 */
function playedRange(plans: TransitionPlan[], i: number, t: Track): { from: number; to: number } | undefined {
  if (!t.durationSec || !t.bpm) return undefined;
  const next = plans[i];
  const from = i > 0 ? (plans[i - 1].inSec ?? 0) : (t.beatgrid[0]?.startSec ?? 0);
  const to = next?.outSec === undefined ? t.durationSec : next.outSec + next.bars * (240 / t.bpm);
  return { from, to: Math.min(t.durationSec, to) };
}

function Head() {
  return (
    <section className="kw-head">
      <span className="eyebrow">셋 만들기</span>
      <h1>에너지 곡선으로 셋 만들기</h1>
      <p className="muted">
        길이와 에너지 흐름을 정하면 내 라이브러리에서 키가 맞고 템포가 자연스럽게 이어지는 순서를 찾아요. 마음에 드는 곡은 고정하고, 나머지는 다시 뽑으세요.
      </p>
    </section>
  );
}
