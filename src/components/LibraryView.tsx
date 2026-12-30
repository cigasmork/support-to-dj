import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { computeSummary } from '../lib/library/summary';
import { parseCamelot } from '../lib/library/keys';
import { KeyChip } from './KeyChip';
import { MoreMenu } from './MoreMenu';
import { Deck } from './Deck';
import { ConnectButton, MediaNotes, MediaStatus } from './MediaPanel';
import { SeratoCues } from './SeratoCues';
import { StatsBoard } from './StatsBoard';
import { TrackWave, useMedia } from './TrackWave';
import { media } from '../lib/media/media';
import { PLATFORM_LABEL, type ParsedLibrary, type Track } from '../lib/library/types';

type SortKey = 'title' | 'artist' | 'bpm' | 'camelot' | 'durationSec' | 'bitrateKbps' | 'genre' | 'playCount' | 'dateAdded' | 'cues';

const COLS: { key: SortKey; label: string; num?: boolean }[] = [
  { key: 'title', label: '제목' },
  { key: 'artist', label: '아티스트' },
  { key: 'bpm', label: 'BPM', num: true },
  { key: 'camelot', label: '키' },
  { key: 'durationSec', label: '길이', num: true },
  { key: 'bitrateKbps', label: '비트레이트', num: true },
  { key: 'genre', label: '장르' },
  { key: 'playCount', label: '재생', num: true },
  { key: 'dateAdded', label: '추가일' },
  { key: 'cues', label: '핫큐', num: true },
];

const ROW_LIMIT = 400;

function fmtDur(sec?: number): string {
  if (!sec) return '';
  const s = Math.round(sec);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function fmtHours(sec: number): string {
  const h = sec / 3600;
  return h >= 10 ? `${Math.round(h)}시간` : `${h.toFixed(1)}시간`;
}

const hotCount = (t: Track) => t.cues.filter((c) => c.hotcue !== null).length;

function sortValue(t: Track, k: SortKey): string | number | undefined {
  if (k === 'cues') return hotCount(t);
  if (k === 'camelot') {
    const p = parseCamelot(t.camelot);
    return p ? p.number * 2 + (p.minor ? 0 : 1) : undefined;
  }
  return t[k];
}

export function LibraryView({
  library,
  fileNames,
  ms,
  savedAt,
  stored,
  playlistId,
  onPlaylist,
  onReset,
  onForget,
  onUpdate,
  includeShort,
  onToggleShort,
}: {
  library: ParsedLibrary;
  fileNames: string[];
  ms: number;
  /** 저장소에서 불러왔으면 저장한 시각 */
  savedAt?: string;
  /** 이 브라우저에 저장돼 있는지 */
  stored: boolean;
  /** 보고 있는 플레이리스트. null이면 전체 컬렉션 */
  playlistId: string | null;
  onPlaylist: (id: string | null) => void;
  onReset: () => void;
  onForget: () => void;
  /** 라이브러리를 보강한 결과(Serato 큐 채우기) */
  onUpdate?: (lib: ParsedLibrary) => void;
  /** 짧은 파일(30초 미만)도 넣는 설정인지 */
  includeShort?: boolean;
  /** 설정을 바꾸고 다시 읽는다. 다시 읽을 파일이 없으면 false */
  onToggleShort?: (on: boolean) => Promise<boolean>;
}) {
  const [shortNote, setShortNote] = useState<string>();
  const [tab, setTab] = useState<'tracks' | 'stats'>('tracks');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'dateAdded', dir: -1 });

  const byId = useMemo(() => new Map(library.tracks.map((t) => [t.id, t])), [library]);
  const playlist = library.playlists.find((p) => p.id === playlistId);
  // 보고 있는 곳(전체 또는 고른 플레이리스트)의 곡. 표와 통계가 같은 곡을 센다
  const tracks = useMemo(
    () => (playlist ? playlist.trackIds.map((id) => byId.get(id)).filter((t): t is Track => !!t) : library.tracks),
    [library, playlist, byId],
  );
  const summary = useMemo(() => computeSummary({ ...library, tracks }), [library, tracks]);

  const rows = useMemo(() => {
    let list = tracks;
    const q = query.trim().toLowerCase();
    if (q) {
      list = list.filter((t) =>
        [t.title, t.artist, t.genre, t.label, t.camelot, t.bpm?.toFixed(0)].some((v) => v && String(v).toLowerCase().includes(q)),
      );
    }
    if (!playlist || query) {
      list = [...list].sort((a, b) => {
        const va = sortValue(a, sort.key);
        const vb = sortValue(b, sort.key);
        if (va === undefined && vb === undefined) return 0;
        if (va === undefined) return 1;
        if (vb === undefined) return -1;
        return (typeof va === 'number' && typeof vb === 'number' ? va - vb : String(va).localeCompare(String(vb))) * sort.dir;
      });
    }
    return list;
  }, [tracks, playlist, query, sort]);

  const download = () => {
    const blob = new Blob([JSON.stringify(library, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `library-${library.platform}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  const pct = (n: number) => (summary.trackCount ? Math.round((n / summary.trackCount) * 100) : 0);
  const skippedTotal = Object.values(library.skipped).reduce((a, b) => a + b, 0);

  const isSerato = library.platform === 'serato';
  const cues = onUpdate && <SeratoCues library={library} onUpdate={onUpdate} />;
  const sortable = !playlist || !!query;

  // 다른 플레이리스트를 고르거나 찾거나 정렬을 바꾸면 목록을 맨 위부터 보여 준다
  const wrap = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (wrap.current) wrap.current.scrollTop = 0;
  }, [playlistId, query, sort]);

  // 고른 곡: undefined = 아직 고르지 않음(넓은 화면에서는 첫 곡을 띄운다), null = 재생 줄을 닫음
  const m = useMedia();
  const [picked, setPicked] = useState<string | null>();
  const wide = useRef(window.matchMedia('(min-width: 1180px)').matches);
  const visible = useMemo(() => rows.slice(0, ROW_LIMIT), [rows]);
  const deckId = picked === undefined && wide.current ? visible[0]?.id : picked;
  const deck = deckId ? byId.get(deckId) : undefined;
  // 화면에 보이는 곡부터 파형을 만든다
  useEffect(() => media.setOrder([...visible, ...tracks].map((t) => t.id)), [visible, tracks]);
  const step = (d: 1 | -1) => {
    const i = visible.findIndex((t) => t.id === deckId);
    const n = Math.max(0, Math.min(visible.length - 1, i + d));
    if (!visible[n]) return;
    setPicked(visible[n].id);
    const row = wrap.current?.querySelectorAll<HTMLElement>('tbody tr')[n];
    row?.scrollIntoView({ block: 'nearest' });
    // 목록에서 화살표로 옮길 때는 초점도 따라간다
    if (wrap.current?.contains(document.activeElement)) row?.querySelector<HTMLElement>('.row-open')?.focus({ preventScroll: true });
  };

  return (
    <main className="lib">
      <section className="lib-head">
        <h1>{playlist ? playlist.name : '전체 컬렉션'}</h1>
        <span className="muted">{summary.trackCount.toLocaleString()}곡</span>
        <div className="seg" role="group" aria-label="보기">
          <button className={tab === 'tracks' ? 'on' : ''} aria-pressed={tab === 'tracks'} onClick={() => setTab('tracks')}>
            곡 목록
          </button>
          <button className={tab === 'stats' ? 'on' : ''} aria-pressed={tab === 'stats'} onClick={() => setTab('stats')}>
            통계
          </button>
        </div>
        {/* 좁은 화면에서는 왼쪽 메뉴가 접혀 있어서 여기서도 고를 수 있게 한다 */}
        {library.playlists.length > 0 && (
          <select className="lib-pl" aria-label="플레이리스트" value={playlist ? playlist.id : ''} onChange={(e) => onPlaylist(e.target.value || null)}>
            <option value="">전체 컬렉션 ({library.tracks.length.toLocaleString()})</option>
            {library.playlists.map((p) => (
              <option key={p.id} value={p.id}>
                {[...p.path, p.name].join(' / ')} ({p.trackIds.length.toLocaleString()})
              </option>
            ))}
          </select>
        )}
        <input
          className="search"
          type="search"
          aria-label="곡 찾기"
          placeholder="제목, 아티스트, 장르, 키(8A), BPM으로 찾기"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setTab('tracks');
          }}
        />
        <div className="lib-actions">
          <a className="btn-acc" href="#/gig">
            공연 점검
          </a>
          <button className="ghost" onClick={onReset}>
            다른 파일
          </button>
          <MoreMenu>
            {!m.sample && <ConnectButton className="">{m.folder ? '다른 음악 폴더 연결' : '음악 폴더 연결(파형·재생)'}</ConnectButton>}
            {(m.folder || m.known) && <button onClick={media.disconnect}>음악 폴더 연결 끊기</button>}
            <button onClick={download}>JSON으로 저장</button>
            {stored && (
              <button className="danger" onClick={onForget} title="이 브라우저에 저장된 라이브러리와 공연 점검 표시를 지워요">
                라이브러리 지우기
              </button>
            )}
          </MoreMenu>
        </div>
      </section>

      <div className="lib-notes">
      <MediaNotes />
      {isSerato && cues}

      {(library.warnings.length > 0 || skippedTotal > 0) && (
        <details className="notes">
          <summary>
            {[skippedTotal > 0 && `건너뛴 항목 ${skippedTotal.toLocaleString()}개`, library.warnings.length > 0 && `읽으면서 알린 점 ${library.warnings.length}개`].filter(Boolean).join(' · ')}
          </summary>
          {skippedTotal > 0 && (
            <p>
              건너뜀: {library.skipped.tooShort ? `짧은 파일 ${library.skipped.tooShort} ` : ''}
              {library.skipped.builtIn ? `내장 샘플/데모 ${library.skipped.builtIn} ` : ''}
              {library.skipped.nonMusic ? `음악 아님 ${library.skipped.nonMusic} ` : ''}
              {library.skipped.notLocal ? `로컬 파일 없음 ${library.skipped.notLocal}` : ''}
            </p>
          )}
          {library.skipped.tooShort > 0 && onToggleShort && (
            <p>
              30초보다 짧은 파일(샘플·루프 등)은 기본으로 빼고 읽어요. 그래서 루프·샘플만 모은 플레이리스트는 비어 보일 수 있어요.{' '}
              <button className="ghost sm" onClick={async () => setShortNote((await onToggleShort(true)) ? undefined : '설정을 바꿨어요. 라이브러리 파일을 다시 넣으면 짧은 파일도 함께 읽어요.')}>
                짧은 파일도 넣어서 다시 읽기
              </button>
            </p>
          )}
          {library.warnings.map((w) => (
            <p key={w}>{w}</p>
          ))}
        </details>
      )}
      {(includeShort || shortNote) && onToggleShort && (
        <section className="notes">
          {shortNote && <p>{shortNote}</p>}
          {includeShort && !shortNote && (
            <p>
              30초보다 짧은 파일(샘플·루프)도 함께 읽고 있어요. 곡 통계와 셋 만들기 후보에도 들어가요.{' '}
              <button className="ghost sm" onClick={async () => setShortNote((await onToggleShort(false)) ? undefined : '설정을 바꿨어요. 라이브러리 파일을 다시 넣으면 짧은 파일을 빼고 읽어요.')}>
                짧은 파일 빼고 다시 읽기
              </button>
            </p>
          )}
        </section>
      )}

      </div>

      {/* 큐를 읽는 도중에 탭을 바꿔도 끊기지 않게 떼지 않고 숨기기만 한다 */}
      <div className="lib-stats" hidden={tab !== 'stats'}>
        <section className="stats">
          <Stat label="BPM 있음" pct={pct(summary.withBpm)} value={`${pct(summary.withBpm)}%`} sub={summary.bpmMedian ? `중앙값 ${Math.round(summary.bpmMedian)}` : undefined} />
          <Stat label="키 있음" pct={pct(summary.withKey)} value={`${pct(summary.withKey)}%`} sub={`${summary.trackCount - summary.withKey}곡 없음`} />
          <Stat label="핫큐 있는 곡" pct={pct(summary.withHotCues)} value={`${pct(summary.withHotCues)}%`} sub={`핫큐 ${summary.hotCueCount.toLocaleString()}개`} />
          <Stat label="320 미만 손실 압축" value={summary.lowBitrate.toLocaleString()} sub="곡" warn={summary.lowBitrate > 0} />
          {!playlist && <Stat label="플레이리스트" value={summary.playlistCount.toLocaleString()} />}
          <Stat label="총 길이" value={fmtHours(summary.totalDurationSec)} sub={summary.firstAdded ? `${summary.firstAdded.slice(0, 4)}년부터` : undefined} />
        </section>
        <StatsBoard tracks={tracks} summary={summary} />
        {!isSerato && cues}
      </div>

      <section className="browser" hidden={tab !== 'tracks'}>
        <div className="table-wrap" ref={wrap}>
            <table>
              <thead>
                <tr>
                  {COLS.map((c) => (
                    <Fragment key={c.key}>
                    {c.key === 'bpm' && <th className="wave-th">파형</th>}
                    <th
                      className={c.num ? 'num' : c.key === 'artist' ? 'artist' : ''}
                      aria-sort={sortable && sort.key === c.key ? (sort.dir === 1 ? 'ascending' : 'descending') : undefined}
                    >
                      <button onClick={() => setSort((s) => ({ key: c.key, dir: s.key === c.key ? (-s.dir as 1 | -1) : c.num ? -1 : 1 }))}>
                        {c.label}
                        {sortable && sort.key === c.key ? <span aria-hidden>{sort.dir === 1 ? ' ↑' : ' ↓'}</span> : ''}
                      </button>
                    </th>
                    </Fragment>
                  ))}
                </tr>
              </thead>
              <tbody
                onKeyDown={(e) => {
                  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
                  e.preventDefault();
                  step(e.key === 'ArrowDown' ? 1 : -1);
                }}
              >
                {visible.map((t, i) => (
                  <tr key={`${t.id}-${i}`} className={t.id === deckId ? 'sel' : undefined} onClick={(e) => !(e.target as HTMLElement).closest('a') && setPicked(t.id)}>
                    <td className="title" title={t.location}>
                      <button className="row-open" aria-pressed={t.id === deckId}>
                        {t.title}
                        {t.mix && t.mix !== 'Original Mix' ? <span className="muted"> ({t.mix})</span> : null}
                        <span className="row-artist muted">{t.artist}</span>
                      </button>
                    </td>
                    <td className="artist">{t.artist}</td>
                    <td className="wave">
                      <TrackWave track={t} />
                    </td>
                    <td className="num">{t.bpm ? t.bpm.toFixed(t.bpm % 1 ? 1 : 0) : ''}</td>
                    <td>
                      {t.camelot ? (
                        <a
                          className="key-link"
                          href={`#/keys?${new URLSearchParams({ k: t.camelot, t: t.id, ...(t.bpm ? { bpm: String(Math.round(t.bpm * 10) / 10) } : {}) })}`}
                          title="키 휠에서 이 곡 다음에 섞을 곡 보기"
                        >
                          <KeyChip camelot={t.camelot} />
                        </a>
                      ) : (
                        <KeyChip camelot={t.camelot} />
                      )}
                    </td>
                    <td className="num">{fmtDur(t.durationSec)}</td>
                    <td className={`num${t.bitrateKbps && t.bitrateKbps < 315 && t.fileType === 'mp3' ? ' warn' : ''}`}>
                      {t.bitrateKbps ?? ''}
                    </td>
                    <td className="muted">{t.genre}</td>
                    <td className="num">{t.playCount ?? ''}</td>
                    <td className="muted">{t.dateAdded}</td>
                    <td className="num">{hotCount(t) || ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          {rows.length === 0 && <p className="muted lib-none">{query ? '찾는 곡이 없어요.' : '이 플레이리스트에는 읽은 곡이 없어요.'}</p>}
        </div>
      </section>

      {tab === 'tracks' && deck && <Deck track={deck} onClose={() => setPicked(null)} onStep={step} />}

      <section className="lib-foot">
        <ul className="lib-sum" aria-label="요약">
          <li>BPM <b>{pct(summary.withBpm)}%</b></li>
          <li>키 <b>{pct(summary.withKey)}%</b></li>
          <li>핫큐 <b>{pct(summary.withHotCues)}%</b></li>
          <li className={summary.lowBitrate > 0 ? 'warn' : ''}>320 미만 <b>{summary.lowBitrate.toLocaleString()}곡</b></li>
          <li>총 <b>{fmtHours(summary.totalDurationSec)}</b></li>
        </ul>
        {tab === 'tracks' && (query || rows.length > ROW_LIMIT) && (
          <span role="status">
            {query && `찾은 곡 ${rows.length.toLocaleString()}곡`}
            {rows.length > ROW_LIMIT && `${query ? ' · ' : ''}앞의 ${ROW_LIMIT}곡만 표시`}
          </span>
        )}
        <MediaStatus />
        <span className="lib-src" title={`${fileNames.join(', ')} · ${ms}ms`}>
          {PLATFORM_LABEL[library.platform]}
          {library.appVersion ? ` ${library.appVersion}` : ''} · {fileNames.join(', ')}
          {stored && ` · 이 브라우저에 저장됨${savedAt ? ` (${new Date(savedAt).toLocaleString()})` : ''}`}
        </span>
      </section>
    </main>
  );
}

function Stat({ label, value, sub, warn, pct }: { label: string; value: string; sub?: string; warn?: boolean; pct?: number }) {
  return (
    <div className={`stat${warn ? ' warn' : ''}`}>
      <span className="stat-label">{label}</span>
      <span className="stat-value">{value}</span>
      {pct !== undefined && (
        <span className="meter" aria-hidden>
          <i style={{ width: `${pct}%` }} />
        </span>
      )}
      {sub && <span className="stat-sub">{sub}</span>}
    </div>
  );
}
