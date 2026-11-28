import { Fragment, useEffect, useMemo, useState } from 'react';
import { moveTargets, MOVES, TECHNIQUE_LABEL, type MoveId, type MoveInfo } from '../lib/harmony/camelot';
import { computeEnergies, energyLabel } from '../lib/harmony/energy';
import { MOODS, recommendNext, type Mood, type Ranked } from '../lib/harmony/recommend';
import { parseCamelot } from '../lib/library/keys';
import type { ParsedLibrary, Track } from '../lib/library/types';
import { EmptyLibrary } from './common';
import { KeyChip } from './KeyChip';
import { TrackSearch } from './TrackSearch';
import { Wheel } from './Wheel';

const RANGES = [6, 10, 16];
const LIST_LIMIT = 50;

interface KwState {
  key: string;
  trackId?: string;
  bpm: string;
  lock: boolean;
  range: number;
  mood?: Mood;
}

const DEFAULT: KwState = { key: '8A', bpm: '', lock: true, range: 6 };
// 다른 탭에 갔다 와도 상태가 남도록(주소에 값이 없을 때만 씀)
let lastState: KwState | undefined;

function readHash(): KwState {
  const q = location.hash.split('?')[1];
  if (!q) return lastState ?? DEFAULT;
  const p = new URLSearchParams(q);
  const k = p.get('k')?.toUpperCase();
  const mood = p.get('mood') as Mood | null;
  return {
    key: k && parseCamelot(k) ? k : DEFAULT.key,
    trackId: p.get('t') ?? undefined,
    bpm: p.get('bpm') ?? '',
    lock: p.get('lock') !== '0',
    range: RANGES.includes(Number(p.get('range'))) ? Number(p.get('range')) : DEFAULT.range,
    mood: MOODS.some((m) => m.id === mood) ? mood! : undefined,
  };
}

function writeHash(s: KwState) {
  const p = new URLSearchParams();
  p.set('k', s.key);
  if (s.trackId) p.set('t', s.trackId);
  if (s.bpm) p.set('bpm', s.bpm);
  if (!s.lock) p.set('lock', '0');
  if (s.range !== DEFAULT.range) p.set('range', String(s.range));
  if (s.mood) p.set('mood', s.mood);
  history.replaceState(null, '', `#/keys?${p.toString()}`);
  lastState = s;
}

const fmtBpm = (b: number) => (Math.round(b * 10) / 10).toString();
const fmtPct = (x: number) => `${x > 0 ? '+' : x < 0 ? '−' : '±'}${Math.abs(x).toFixed(1)}%`;

export function KeyWheelView({ library, onLoadSample }: { library?: ParsedLibrary; onLoadSample: () => void }) {
  const [s, setS] = useState<KwState>(readHash);
  const [filter, setFilter] = useState<MoveId | 'all'>('all');
  const [trail, setTrail] = useState<string[]>([]);
  const set = (patch: Partial<KwState>) => setS((prev) => ({ ...prev, ...patch }));

  useEffect(() => writeHash(s), [s]);

  const tracks = library?.tracks;
  const byId = useMemo(() => new Map((tracks ?? []).map((t) => [t.id, t])), [tracks]);
  const energies = useMemo(() => (tracks ? computeEnergies(tracks) : undefined), [tracks]);
  const counts = useMemo(() => {
    if (!tracks) return undefined;
    const m = new Map<string, number>();
    for (const t of tracks) if (t.camelot) m.set(t.camelot, (m.get(t.camelot) ?? 0) + 1);
    return m;
  }, [tracks]);

  const track = s.trackId ? byId.get(s.trackId) : undefined;
  const typedBpm = Number(s.bpm.replace(',', '.'));
  const deckBpm = typedBpm > 0 ? typedBpm : track?.bpm;

  const result = useMemo(() => {
    if (!tracks) return undefined;
    return recommendNext({ key: s.key, track, deckBpm }, tracks, energies, {
      pitchRange: s.range,
      keyLock: s.lock,
      mood: s.mood,
      limit: Infinity,
    });
  }, [tracks, energies, s.key, track, deckBpm, s.range, s.lock, s.mood]);

  // 지금 들리는 키(키 락 꺼짐 + 템포 변경 시 원래 키와 다를 수 있음)
  const heardKey = result?.currentHeard?.key ?? s.key;
  const targets = useMemo(() => moveTargets(heardKey), [heardKey]);
  const moveByKey = useMemo(() => new Map<string, MoveInfo>(targets.filter((t) => t.move.id !== 'same').map((t) => [t.key, t.move])), [targets]);
  const mood = MOODS.find((m) => m.id === s.mood);
  const preferred = useMemo(() => new Set(targets.filter((t) => mood?.prefer.includes(t.move.id)).map((t) => t.key)), [targets, mood]);

  const perMove = useMemo(() => {
    const m = new Map<MoveId, number>();
    for (const r of result?.items ?? []) m.set(r.move.id, (m.get(r.move.id) ?? 0) + 1);
    return m;
  }, [result]);
  const shown = useMemo(
    () => (result?.items ?? []).filter((r) => filter === 'all' || r.move.id === filter).slice(0, LIST_LIMIT),
    [result, filter],
  );

  const pickKey = (key: string) => {
    set({ key, trackId: undefined });
    setTrail([]);
  };
  const pickTrack = (t: Track, chain = false) => {
    if (!t.camelot) return;
    if (chain && track) setTrail((tr) => [...tr, track.id].slice(-12));
    else if (!chain) setTrail([]);
    set({ key: t.camelot, trackId: t.id, bpm: chain && s.bpm ? s.bpm : t.bpm ? fmtBpm(t.bpm) : s.bpm });
    setFilter('all');
  };
  const back = (i: number) => {
    const t = byId.get(trail[i]);
    setTrail((tr) => tr.slice(0, i));
    if (t?.camelot) set({ key: t.camelot, trackId: t.id });
  };

  const pitchOfTrack = track?.bpm && deckBpm ? ((deckBpm - track.bpm) / track.bpm) * 100 : undefined;

  return (
    <main className="kw">
      <section className="kw-head">
        <span className="eyebrow">Key wheel</span>
        <h1>다음에 뭘 섞을까</h1>
        <p className="muted">
          지금 키(또는 곡)를 고르면 어울리는 키 이동과{tracks ? ' 내 라이브러리에서 다음 곡' : ' 이동 방법'}을 보여줍니다. 휠의 칸을 누르면 그 키로 바뀝니다.
        </p>
      </section>

      <div className="kw-grid">
        <div className="kw-left">
          <Wheel
            current={heardKey}
            moves={moveByKey}
            preferred={preferred}
            counts={counts}
            centerSub={deckBpm ? `${fmtBpm(deckBpm)} BPM` : undefined}
            onPick={pickKey}
          />
          <div className="legend">
            <span className="lg blend">블렌드 가능</span>
            <span className="lg quick">짧게 섞기</span>
            <span className="lg cut">컷만</span>
            {mood && <span className="lg pref">지금 분위기에 추천</span>}
          </div>
          {result?.currentHeard && result.currentHeard.key !== s.key && (
            <p className="heard-note">
              키 락이 꺼져 있어서 <KeyChip camelot={s.key} /> 곡의 템포를 {fmtPct(pitchOfTrack ?? 0)} 바꾸면 <KeyChip camelot={result.currentHeard.key} />로 들립니다
              {result.currentHeard.boundary ? ` (반음 경계라 ${result.currentHeard.alt}로 들릴 수도 있음)` : ''}. 휠은 들리는 키 기준입니다.
            </p>
          )}
        </div>

        <div className="kw-right">
          <section className="kw-now">
            <div className="kw-row">
              <span className="kw-label">지금</span>
              {track ? (
                <div className="now-track">
                  <KeyChip camelot={track.camelot} />
                  <div>
                    <b>{track.title}</b>
                    <span className="muted small">
                      {track.artist}
                      {track.bpm ? ` · 원래 ${fmtBpm(track.bpm)} BPM` : ''}
                    </span>
                  </div>
                  <button className="x" aria-label="곡 선택 지우기" onClick={() => set({ trackId: undefined })}>
                    ×
                  </button>
                </div>
              ) : (
                <span className="muted small">키 {s.key}만 고름 · 아래에서 곡을 찾으면 BPM도 맞춰집니다</span>
              )}
            </div>
            {tracks && (
              <TrackSearch
                tracks={tracks}
                placeholder="지금 트는 곡 찾기 (제목·아티스트)"
                disabledReason={(t) => (t.camelot ? undefined : '키 없음')}
                onPick={(t) => pickTrack(t)}
              />
            )}
            {trail.length > 0 && (
              <div className="trail">
                <span className="muted small">지나온 곡</span>
                {trail.map((id, i) => {
                  const t = byId.get(id);
                  return t ? (
                    <button key={`${id}-${i}`} className="trail-chip" onClick={() => back(i)} title="이 곡으로 돌아가기">
                      <KeyChip camelot={t.camelot} /> {t.title}
                    </button>
                  ) : null;
                })}
                <span className="trail-chip cur">
                  <KeyChip camelot={track?.camelot} /> {track?.title}
                </span>
              </div>
            )}
          </section>

          <section className="kw-controls">
            <label className="kw-ctl">
              <span>덱 BPM</span>
              <input
                inputMode="decimal"
                placeholder={track?.bpm ? fmtBpm(track.bpm) : '예: 124'}
                value={s.bpm}
                onChange={(e) => set({ bpm: e.target.value.replace(/[^0-9.,]/g, '').slice(0, 6) })}
              />
              {pitchOfTrack !== undefined && Math.abs(pitchOfTrack) >= 0.05 && <small className="muted">곡 대비 {fmtPct(pitchOfTrack)}</small>}
            </label>
            <div className="kw-ctl">
              <span>피치 범위</span>
              <div className="seg-btns">
                {RANGES.map((r) => (
                  <button key={r} className={s.range === r ? 'on' : ''} onClick={() => set({ range: r })}>
                    ±{r}%
                  </button>
                ))}
              </div>
            </div>
            <label className="kw-ctl switch">
              <span>키 락</span>
              <input type="checkbox" checked={s.lock} onChange={(e) => set({ lock: e.target.checked })} />
              <i aria-hidden />
              <small className="muted">{s.lock ? '켜짐: 템포를 바꿔도 키 유지' : '꺼짐: 템포를 바꾸면 키도 바뀜'}</small>
            </label>
          </section>

          <section className="kw-mood">
            <span className="kw-label">플로어</span>
            <div className="seg-btns wrap">
              <button className={!s.mood ? 'on' : ''} onClick={() => set({ mood: undefined })}>
                선택 안 함
              </button>
              {MOODS.map((m) => (
                <button key={m.id} className={s.mood === m.id ? 'on' : ''} onClick={() => set({ mood: m.id })}>
                  {m.label}
                </button>
              ))}
            </div>
            {mood && <p className="muted small mood-hint">{mood.hint}</p>}
          </section>

          <section className="moves">
            {targets.map(({ move, key }) => (
              <button
                key={move.id}
                className={`move ${move.technique}${filter === move.id ? ' on' : ''}${preferred.has(key) ? ' pref' : ''}`}
                onClick={() => (tracks ? setFilter(filter === move.id ? 'all' : move.id) : pickKey(key))}
                title={tracks ? '이 이동의 곡만 보기' : '이 키로 이동'}
              >
                <KeyChip camelot={key} />
                <span className="move-name">
                  {move.label}
                  {preferred.has(key) && <em>추천</em>}
                </span>
                <span className="move-feel muted">{move.feel}</span>
                <span className="move-tech">{TECHNIQUE_LABEL[move.technique]}</span>
                {tracks && <span className="move-count">{perMove.get(move.id) ?? 0}곡</span>}
              </button>
            ))}
          </section>
        </div>
      </div>

      <section className="recs">
        {!tracks ? (
          <EmptyLibrary message="라이브러리를 넣으면 이 키에 맞는 곡까지 추천해요." onLoadSample={onLoadSample} />
        ) : (
          <>
            <div className="recs-head">
              <h2>
                다음 곡 추천
                {filter !== 'all' && (
                  <button className="chip-x" onClick={() => setFilter('all')}>
                    {MOVES[filter].label} ×
                  </button>
                )}
              </h2>
              <span className="muted small">
                {result!.considered.toLocaleString()}곡 중
                {result!.missingKey ? ` · 키 없는 곡 ${result!.missingKey.toLocaleString()}개 제외` : ''}
                {result!.missingBpm ? ` · BPM 없는 곡 ${result!.missingBpm.toLocaleString()}개 제외` : ''}
                {result!.missingKey + result!.missingBpm > 0 && (
                  <>
                    {' '}
                    <a className="link" href="#/gig">
                      Gig check에서 고치기 →
                    </a>
                  </>
                )}
              </span>
            </div>
            {shown.length === 0 ? (
              <p className="muted">조건에 맞는 곡이 없습니다.</p>
            ) : (
              <ol className="rec-list">
                {shown.map((r, i) => (
                  <Fragment key={r.track.id}>
                    {(i === 0 || shown[i - 1].tier !== r.tier) && (r.tier !== 1 || s.mood) && (
                      <li className={`tier-sep t${r.tier}`}>
                        {r.tier === 0
                          ? `지금 분위기(${mood?.label})에 맞는 곡`
                          : r.tier === 1
                            ? '그 밖의 곡'
                            : `피치 범위(±${s.range}%) 밖 · 템포를 많이 바꿔야 함`}
                      </li>
                    )}
                    <RecRow r={r} rank={i + 1} lock={s.lock} onNext={() => pickTrack(r.track, true)} />
                  </Fragment>
                ))}
              </ol>
            )}
          </>
        )}
      </section>
    </main>
  );
}

function RecRow({ r, rank, lock, onNext }: { r: Ranked; rank: number; lock: boolean; onNext: () => void }) {
  const t = r.track;
  const shifted = !lock && r.heard && r.heard.key !== t.camelot;
  return (
    <li className={`rec ${r.move.technique}${r.bpm && !r.bpm.inRange ? ' out' : ''}`}>
      <span className="rank">{rank}</span>
      <div className="rec-key">
        <KeyChip camelot={t.camelot} />
        {shifted && (
          <span className="heard" title={`키 락 없이 덱 BPM에 맞추면 ${r.heard!.key}로 들림${r.heard!.boundary ? ` (또는 ${r.heard!.alt})` : ''}`}>
            → <KeyChip camelot={r.heard!.key} />
            {r.heard!.boundary ? '?' : ''}
          </span>
        )}
      </div>
      <div className="rec-title">
        <b>{t.title}</b>
        {t.mix && t.mix !== 'Original Mix' ? <span className="muted"> ({t.mix})</span> : null}
        <span className="muted small">{t.artist}</span>
      </div>
      <div className="rec-bpm num">
        {t.bpm ? fmtBpm(t.bpm) : '–'}
        {r.bpm && (
          <small className={r.bpm.inRange ? 'muted' : 'warn'}>
            {r.bpm.ratio !== 1 ? (r.bpm.ratio === 2 ? '×2 ' : '½ ') : ''}
            {fmtPct(r.bpm.diffPct)}
          </small>
        )}
      </div>
      <div className="rec-move">
        <span className="move-name">{r.move.label}</span>
        <span className="move-tech">{TECHNIQUE_LABEL[r.move.technique]}</span>
      </div>
      <div className="rec-energy" title={r.energy?.estimated ? '추정 에너지(장르·BPM)' : '태그된 에너지'}>
        {r.energy ? (
          <>
            <span className="num">
              {energyLabel(r.energy)}
            </span>
            {r.energyDelta !== undefined && Math.round(r.energyDelta) !== 0 && (
              <small className={r.energyDelta > 0 ? 'up' : 'down'}>{r.energyDelta > 0 ? `▲${Math.round(r.energyDelta)}` : `▼${Math.round(-r.energyDelta)}`}</small>
            )}
          </>
        ) : (
          '–'
        )}
      </div>
      <div className="rec-plays muted small">{t.playCount ? `${t.playCount}회` : ''}</div>
      <button className="ghost sm" onClick={onNext} title="이 곡을 지금 곡으로 두고 그다음을 추천">
        이 곡으로 →
      </button>
    </li>
  );
}
