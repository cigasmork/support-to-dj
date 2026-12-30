import { useEffect, useMemo, useState } from 'react';
import { flushSync } from 'react-dom';
import { CHECK_ORDER, CHECKS, issueKey, median, runChecks, type CheckId, type Issue, type Severity } from '../lib/gig/checks';
import { guideFor, storeLinks } from '../lib/gig/guides';
import { describePlan, mergeExport, planMerge, type MergePlan } from '../lib/gig/merge';
import type { ExportJob } from '../lib/export/formats';
import { ExportButtons } from './ExportButtons';
import { scoreReport, type CheckSummary } from '../lib/gig/score';
import { PLATFORM_LABEL, type ParsedLibrary, type Track } from '../lib/library/types';
import { EmptyLibrary, TrackLine } from './common';

const SEVERITY_LABEL: Record<Severity, string> = { critical: '심각', warn: '주의', tidy: '정리', tip: '추천' };
const SEVERITIES: Severity[] = ['critical', 'warn', 'tidy', 'tip'];
/** 카드를 펼쳤을 때 처음 보여 주는 곡 수. "더 보기"는 MORE씩 늘린다 */
const PAGE = 10;
const MORE = 50;

function readScope(): string | null {
  const q = location.hash.split('?')[1];
  return q ? new URLSearchParams(q).get('pl') : null;
}

export function GigCheckView({
  library,
  onLoadSample,
  fixed,
  onToggleFixed,
  onClearFixed,
}: {
  library?: ParsedLibrary;
  onLoadSample: () => void;
  fixed: ReadonlySet<string>;
  onToggleFixed: (key: string) => void;
  onClearFixed: (keys: string[]) => void;
}) {
  const [playlistId, setPlaylistId] = useState<string | null>(readScope);
  const [severity, setSeverity] = useState<Severity | 'all'>('all');

  useEffect(() => {
    history.replaceState(null, '', playlistId ? `#/gig?pl=${encodeURIComponent(playlistId)}` : '#/gig');
  }, [playlistId]);

  const byId = useMemo(() => new Map((library?.tracks ?? []).map((t) => [t.id, t])), [library]);
  const playlist = library?.playlists.find((p) => p.id === playlistId);

  const ctxBase = useMemo(() => {
    if (!library) return undefined;
    return {
      platform: library.platform,
      now: new Date(),
      libraryBpmMedian: median(library.tracks.map((t) => t.bpm).filter((b): b is number => !!b)),
      hasPlayCounts: library.tracks.some((t) => (t.playCount ?? 0) > 0),
    };
  }, [library]);

  const { list, issues } = useMemo(() => {
    if (!library || !ctxBase) return { list: [] as Track[], issues: [] as Issue[] };
    const list = playlist ? playlist.trackIds.map((id) => byId.get(id)).filter((t): t is Track => !!t) : library.tracks;
    return { list, issues: runChecks(list, { ...ctxBase, scope: playlist ? 'playlist' : 'library' }) };
  }, [library, ctxBase, playlist, byId]);

  const uniqueCount = useMemo(() => new Set(list.map((t) => t.id)).size, [list]);
  const report = useMemo(() => scoreReport(uniqueCount, issues, fixed), [uniqueCount, issues, fixed]);

  if (!library) {
    return (
      <main className="gig">
        <GigHead />
        <EmptyLibrary message="라이브러리를 넣으면 공연 전에 고칠 곡을 찾아 드려요." onLoadSample={onLoadSample} />
      </main>
    );
  }

  const scopeName = playlist ? playlist.name : '전체 컬렉션';
  // 심각한 것부터(같은 등급 안에서는 원래 순서)
  const shown = report.checks
    .filter((c) => c.open.length || c.fixed.length)
    .sort((a, b) => SEVERITIES.indexOf(CHECKS[a.id].severity) - SEVERITIES.indexOf(CHECKS[b.id].severity));
  const perSeverity = SEVERITIES.map((sv) => ({ sv, n: shown.filter((c) => CHECKS[c.id].severity === sv).length })).filter((x) => x.n);
  // 범위를 바꿔 고른 등급의 항목이 없어지면 전체를 보여 준다
  const filter = perSeverity.some((x) => x.sv === severity) ? severity : 'all';
  const visible = filter === 'all' ? shown : shown.filter((c) => CHECKS[c.id].severity === filter);
  const firstOpen = visible.find((c) => c.open.length)?.id;
  const jump = (e: React.MouseEvent, id: CheckId) => {
    e.preventDefault();
    // 걸러져 안 보이는 항목일 수 있으므로 먼저 전체로 되돌려 그린다
    if (filter !== 'all' && CHECKS[id].severity !== filter) flushSync(() => setSeverity('all'));
    const el = document.getElementById(`gig-${id}`);
    if (el instanceof HTMLDetailsElement) el.open = true;
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const clean = CHECK_ORDER.filter((id) => (!CHECKS[id].playlistOnly || playlist) && !shown.some((c) => c.id === id));
  const fixedHere = issues.filter((i) => fixed.has(issueKey(i))).map(issueKey);

  return (
    <main className="gig">
      <GigHead />

      <section className="gig-scope">
        <label>
          <span className="kw-label">점검 범위</span>
          <select value={playlistId ?? ''} onChange={(e) => setPlaylistId(e.target.value || null)}>
            <option value="">전체 컬렉션 ({library.tracks.length.toLocaleString()}곡) · 정리용</option>
            {library.playlists.map((p) => (
              <option key={p.id} value={p.id}>
                {[...p.path, p.name].join(' / ')} ({p.trackIds.length}곡) · 공연용
              </option>
            ))}
          </select>
        </label>
        <p className="muted small">
          {playlist
            ? '플레이리스트 점검은 핫큐 없음과 BPM 흐름(곡 순서)도 봅니다.'
            : '공연 직전에는 공연용 플레이리스트 하나만 골라 점검하세요. 핫큐와 곡 순서까지 봅니다.'}
        </p>
      </section>

      <section className="gig-score">
        <div className={`gig-ready ${report.readiness >= 90 ? 'good' : report.readiness >= 70 ? 'mid' : 'bad'}`}>
          <span className="gig-ready-num">{report.readiness}%</span>
          <span className="gig-ready-label">공연 준비도</span>
          <span className="muted small">
            {report.total.toLocaleString()}곡 중 {report.problemTracks.toLocaleString()}곡에 고칠 것이 있어요
          </span>
        </div>
        <div className="gig-bars">
          {report.checks
            .filter((c) => CHECKS[c.id].scored && (!CHECKS[c.id].playlistOnly || playlist))
            .map((c) => {
              const pct = report.total ? (c.trackCount / report.total) * 100 : 0;
              return (
                <a key={c.id} className={`gig-bar sev-${CHECKS[c.id].severity}${c.trackCount ? '' : ' zero'}`} href={`#gig-${c.id}`} onClick={(e) => jump(e, c.id)}>
                  <span className="gig-bar-label">{CHECKS[c.id].label}</span>
                  <span className="gig-bar-track">
                    <span style={{ width: `${c.trackCount ? Math.max(1.5, pct) : 0}%` }} />
                  </span>
                  <span className="gig-bar-n num">{c.trackCount ? `${c.trackCount.toLocaleString()} · ${pct < 1 ? '<1' : Math.round(pct)}%` : '0'}</span>
                </a>
              );
            })}
        </div>
      </section>

      {fixedHere.length > 0 && (
        <p className="muted small gig-fixed-note">
          고쳤음으로 표시한 항목 {fixedHere.length}개는 점수에서 뺐어요. 라이브러리를 다시 넣으면 초기화됩니다.{' '}
          <button className="link" onClick={() => onClearFixed(fixedHere)}>
            표시 모두 지우기
          </button>
        </p>
      )}

      {perSeverity.length > 1 && (
        <section className="match-summary" aria-label="심각도로 거르기">
          <button className={`match-chip${filter === 'all' ? ' on' : ''}`} aria-pressed={filter === 'all'} onClick={() => setSeverity('all')}>
            전체 <b className="num">{shown.length}</b>
          </button>
          {perSeverity.map(({ sv, n }) => (
            <button key={sv} className={`match-chip${filter === sv ? ' on' : ''}`} aria-pressed={filter === sv} onClick={() => setSeverity(sv)}>
              {SEVERITY_LABEL[sv]} <b className="num">{n}</b>
            </button>
          ))}
        </section>
      )}

      <section className="gig-cards">
        {visible.map((c) => (
          <CheckCard
            key={`${playlistId}-${filter}-${c.id}`}
            summary={c}
            startOpen={c.id === firstOpen}
            library={library}
            byId={byId}
            scopeName={scopeName}
            fixed={fixed}
            onToggleFixed={onToggleFixed}
          />
        ))}
      </section>

      {clean.length > 0 && (
        <section className="gig-clean">
          <span className="kw-label">문제없음</span>
          {clean.map((id) => (
            <span key={id} className="gig-ok">
              ✓ {CHECKS[id].label}
            </span>
          ))}
        </section>
      )}
    </main>
  );
}

/** 목적격 조사(을/를)를 붙인다 */
function withObj(word: string): string {
  const c = word.charCodeAt(word.length - 1);
  const batchim = c >= 0xac00 && c <= 0xd7a3 && (c - 0xac00) % 28 !== 0;
  return `${word}${batchim ? '을' : '를'}`;
}

function GigHead() {
  return (
    <section className="kw-head">
      <span className="eyebrow">공연 점검</span>
      <h1>공연 전에 점검하기</h1>
      <p className="muted">
        비트레이트, BPM·키, 중복, 큐를 한 번에 점검하고 고치는 순서와 방법을 알려 드려요. 태그를 직접 고치지는 않고, 고칠 곡을 플레이리스트로 내보내
        DJ 앱에서 한 번에 고칠 수 있게 합니다.
      </p>
    </section>
  );
}

function CheckCard({
  summary: c,
  startOpen,
  library,
  byId,
  scopeName,
  fixed,
  onToggleFixed,
}: {
  summary: CheckSummary;
  /** 처음에 펼쳐 둘지. 그 뒤에는 사용자가 여닫은 대로 둔다 */
  startOpen: boolean;
  library: ParsedLibrary;
  byId: Map<string, Track>;
  scopeName: string;
  fixed: ReadonlySet<string>;
  onToggleFixed: (key: string) => void;
}) {
  const meta = CHECKS[c.id];
  const [open, setOpen] = useState(startOpen);
  const [limit, setLimit] = useState(PAGE);
  const [showFixed, setShowFixed] = useState(false);
  const isDup = c.id === 'duplicate';

  // 자주 트는 곡부터 고치도록 재생 수 순. 중복은 그룹끼리 모으고, 그룹은 재생 수 합 순.
  const rows = useMemo(() => {
    const base = showFixed ? [...c.open, ...c.fixed] : c.open;
    const plays = (i: Issue) => byId.get(i.trackId)?.playCount ?? 0;
    if (!isDup) return [...base].sort((a, b) => plays(b) - plays(a) || severityRank(a) - severityRank(b));
    const groups = new Map<string, Issue[]>();
    for (const i of base) (groups.get(i.group!) ?? groups.set(i.group!, []).get(i.group!)!).push(i);
    return [...groups.values()]
      .filter((g) => g.length > 1)
      .sort((a, b) => b.reduce((s, i) => s + plays(i), 0) - a.reduce((s, i) => s + plays(i), 0))
      .flatMap((g) => g.sort((a, b) => Number(!!b.keep) - Number(!!a.keep)));
  }, [c, showFixed, byId, isDup]);

  const exportIds = useMemo(() => {
    const ids = c.open.filter((i) => !isDup || !i.keep).map((i) => i.trackId);
    return [...new Set(ids)];
  }, [c, isDup]);

  // 중복 묶음마다 지울 후보의 큐·태그를 남길 파일로 합치는 계획(고침 표시와 무관하게 묶음 전체로)
  const plans = useMemo(() => {
    if (!isDup) return new Map<string, MergePlan>();
    const groups = new Map<string, Issue[]>();
    for (const i of [...c.open, ...c.fixed]) (groups.get(i.group!) ?? groups.set(i.group!, []).get(i.group!)!).push(i);
    const out = new Map<string, MergePlan>();
    for (const [g, list] of groups) {
      const keep = list.find((i) => i.keep);
      if (!keep) continue;
      const donors = list.filter((i) => !i.keep).map((i) => byId.get(i.trackId)!).filter(Boolean);
      if (donors.length) out.set(g, planMerge(byId.get(keep.trackId)!, donors));
    }
    return out;
  }, [c, byId, isDup]);
  const mergeSum = useMemo(() => {
    let groups = 0;
    let hot = 0;
    let mem = 0;
    let tags = 0;
    let otherEdit = 0;
    for (const p of plans.values()) {
      if (p.changed) groups++;
      hot += p.cue?.hotcues ?? 0;
      mem += p.cue?.memory ?? 0;
      tags += p.tags.length;
      if (p.skipped.some((x) => x.reason.includes('다른 편집본'))) otherEdit++;
    }
    return { groups, hot, mem, tags, otherEdit };
  }, [plans]);

  const mergeJob = (): ExportJob => {
    const m = mergeExport([...plans.values()], byId, scopeName);
    return { baseName: `${scopeName} · 중복 정리`, playlists: m.playlists, tracks: m.tracks, sourcePlatform: library.platform, folder: 'Gig check' };
  };

  const exportName = `${scopeName} · ${isDup ? '중복 지울 후보' : meta.label}`;
  const exportJob = (): ExportJob => ({
    baseName: exportName,
    playlists: [{ name: exportName, trackIds: exportIds }],
    tracks: byId,
    sourcePlatform: library.platform,
    folder: 'Gig check',
  });
  const guide = guideFor(c.id, library.platform);
  let lastGroup: string | undefined;

  return (
    <details className={`gig-card sev-${meta.severity}`} id={`gig-${c.id}`} open={open} onToggle={(e) => e.target === e.currentTarget && setOpen(e.currentTarget.open)}>
      <summary>
        <span className={`sev ${meta.severity}`}>{SEVERITY_LABEL[meta.severity]}</span>
        <span className="gig-card-title">{meta.label}</span>
        <span className="gig-card-n num">
          {isDup ? `${new Set(c.open.map((i) => i.group)).size}묶음 · ` : ''}
          {c.trackCount.toLocaleString()}곡
          {c.fixed.length ? <span className="muted"> · 고침 {c.fixed.length}</span> : null}
        </span>
        {!meta.scored && <span className="muted small gig-card-ns">점수에 안 들어감</span>}
      </summary>

      <div className="gig-card-body">
        <p className="gig-why">{meta.why}</p>
        {guide.length > 0 && (
          <div className="gig-guide">
            <span className="kw-label">고치는 법 · {PLATFORM_LABEL[library.platform]}</span>
            <ol>
              {guide.map((g) => (
                <li key={g}>{g}</li>
              ))}
            </ol>
            <p className="muted small">메뉴 이름은 앱 버전에 따라 조금 다를 수 있어요.</p>
          </div>
        )}

        <ExportButtons
          job={exportJob}
          platform={library.platform}
          disabled={!exportIds.length}
          label={`${isDup ? `지울 후보 ${exportIds.length}곡` : `${exportIds.length}곡`}을 플레이리스트로`}
        />
        <div className="gig-actions">
          {c.fixed.length > 0 && (
            <label className="gig-showfixed small">
              <input type="checkbox" checked={showFixed} onChange={(e) => setShowFixed(e.target.checked)} /> 고친 것도 보기
            </label>
          )}
        </div>
        {isDup && plans.size > 0 && (
          <div className="gig-merge-box">
            <span className="kw-label">큐·태그 합치기</span>
            <p className="small">
              {mergeSum.groups
                ? <>
                    {mergeSum.groups}묶음에서{' '}
                    {withObj(
                      [mergeSum.hot ? `핫큐 ${mergeSum.hot}개` : '', mergeSum.mem ? `메모리 큐 ${mergeSum.mem}개` : '', mergeSum.tags ? `태그 ${mergeSum.tags}칸` : '']
                        .filter(Boolean)
                        .join(', ') || '재생 수·날짜',
                    )}{' '}
                    남길 파일로 옮길 수 있어요. 지우기 전에 합친 정보를 DJ 앱으로 가져가세요.
                  </>
                : '지울 후보에만 있는 큐나 태그가 없어요. 바로 정리해도 됩니다.'}
              {mergeSum.otherEdit > 0 && <span className="muted"> 길이가 다른 편집본(Extended 등) {mergeSum.otherEdit}묶음은 큐 위치가 맞지 않아 큐를 옮기지 않아요.</span>}
            </p>
            {mergeSum.groups > 0 && (
              <ExportButtons job={mergeJob} platform={library.platform} formats={['rekordbox', 'traktor']} label="합친 결과를" />
            )}
          </div>
        )}

        <ol className="gig-list">
          {rows.slice(0, limit).map((i) => {
            const t = byId.get(i.trackId);
            if (!t) return null;
            const k = issueKey(i);
            const done = fixed.has(k);
            const sep = isDup && i.group !== lastGroup;
            lastGroup = i.group;
            return (
              <li key={k} className={`gig-row${done ? ' done' : ''}${sep ? ' group-start' : ''}${i.keep ? ' keep' : ''}`}>
                <TrackLine track={t} sub={t.playCount ? `재생 ${t.playCount}회` : undefined}>
                  <span className={`gig-detail small${i.severity === 'critical' ? ' crit' : ''}`}>{i.detail}</span>
                  {(c.id === 'lowBitrate' || c.id === 'suspect320') && (
                    <span className="gig-stores small">
                      {storeLinks(t.artist, t.title).map((s) => (
                        <a key={s.name} href={s.url} target="_blank" rel="noreferrer noopener">
                          {s.name}
                        </a>
                      ))}
                    </span>
                  )}
                  {isDup && i.keep && plans.get(i.group!) && (
                    <ul className="gig-merge small">
                      {describePlan(plans.get(i.group!)!, byId).map((l) => (
                        <li key={l.text} className={l.tone}>
                          {l.text}
                        </li>
                      ))}
                    </ul>
                  )}
                  {!(isDup && i.keep) && (
                    <label className="gig-fix small" title="고쳤으면 체크하세요. 이 브라우저에만 저장됩니다.">
                      <input type="checkbox" checked={done} onChange={() => onToggleFixed(k)} /> 고쳤음
                    </label>
                  )}
                </TrackLine>
              </li>
            );
          })}
        </ol>
        {rows.length > limit && (
          <button className="ghost sm" onClick={() => setLimit((l) => l + MORE)}>
            {Math.min(MORE, rows.length - limit).toLocaleString()}개 더 보기{rows.length - limit > MORE ? ` (남은 ${(rows.length - limit).toLocaleString()}개)` : ''}
          </button>
        )}
      </div>
    </details>
  );
}

const severityRank = (i: Issue) => ({ critical: 0, warn: 1, tidy: 2, tip: 3 })[i.severity];
