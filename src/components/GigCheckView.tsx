import { useEffect, useMemo, useState } from 'react';
import { downloadText, safeFileName, toM3u8, toRekordboxXml } from '../lib/export';
import { CHECK_ORDER, CHECKS, issueKey, median, runChecks, type CheckId, type Issue, type Severity } from '../lib/gig/checks';
import { guideFor, storeLinks } from '../lib/gig/guides';
import { describePlan, mergesToRekordboxXml, planMerge, type MergePlan } from '../lib/gig/merge';
import { scoreReport, type CheckSummary } from '../lib/gig/score';
import { PLATFORM_LABEL, type ParsedLibrary, type Track } from '../lib/library/types';
import { EmptyLibrary, TrackLine } from './common';

const SEVERITY_LABEL: Record<Severity, string> = { critical: '심각', warn: '주의', tidy: '정리', tip: '추천' };
const PAGE = 30;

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
  const shown = report.checks.filter((c) => c.open.length || c.fixed.length);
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

      <section className="gig-cards">
        {shown.map((c) => (
          <CheckCard
            key={`${playlistId}-${c.id}`}
            summary={c}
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

function jump(e: React.MouseEvent, id: CheckId) {
  const el = document.getElementById(`gig-${id}`);
  if (!el) return;
  e.preventDefault();
  el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  if (el instanceof HTMLDetailsElement) el.open = true;
}

function GigHead() {
  return (
    <section className="kw-head">
      <span className="eyebrow">Gig check</span>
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
  library,
  byId,
  scopeName,
  fixed,
  onToggleFixed,
}: {
  summary: CheckSummary;
  library: ParsedLibrary;
  byId: Map<string, Track>;
  scopeName: string;
  fixed: ReadonlySet<string>;
  onToggleFixed: (key: string) => void;
}) {
  const meta = CHECKS[c.id];
  const [limit, setLimit] = useState(PAGE);
  const [showFixed, setShowFixed] = useState(false);
  const [note, setNote] = useState<string>();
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

  const exportMerged = () => {
    const list = [...plans.values()];
    const r = mergesToRekordboxXml(list, [...byId.values()], library.platform, scopeName);
    if (!r.written) return setNote('파일 경로가 있는 곡이 없어서 내보낼 수 없어요.');
    downloadText(`${safeFileName(`${scopeName} · 중복 정리`)}.xml`, r.text, 'application/xml');
    setNote(
      `${r.written}곡을 내보냈어요. Rekordbox › 환경설정 › 고급 › rekordbox xml에서 이 파일을 고른 뒤, 왼쪽 "rekordbox xml › Gig check"의 "남길 파일" 플레이리스트를 컬렉션으로 가져오세요. 큐가 들어간 걸 확인한 다음 "지울 후보"를 정리하면 됩니다.`,
    );
  };

  const exportName = `${scopeName} · ${isDup ? '중복 지울 후보' : meta.label}`;
  const doExport = (kind: 'm3u8' | 'xml') => {
    const tracks = exportIds.map((id) => byId.get(id)!).filter(Boolean);
    const r =
      kind === 'm3u8'
        ? toM3u8(exportName, tracks)
        : toRekordboxXml([{ name: exportName, trackIds: exportIds }], byId, { sourcePlatform: library.platform, folder: 'Gig check' });
    if (!r.written) {
      setNote('파일 경로가 있는 곡이 없어서 내보낼 수 없어요.');
      return;
    }
    downloadText(`${safeFileName(exportName)}.${kind === 'm3u8' ? 'm3u8' : 'xml'}`, r.text, kind === 'm3u8' ? 'audio/x-mpegurl' : 'application/xml');
    setNote(
      `${r.written}곡을 내보냈어요${r.skippedNoLocation ? ` (경로 없는 ${r.skippedNoLocation}곡 제외)` : ''}.` +
        (kind === 'xml' ? ' Rekordbox › 환경설정 › 고급 › rekordbox xml에서 이 파일을 고르면 왼쪽 "rekordbox xml" 아래에 보여요.' : ''),
    );
  };

  const guide = guideFor(c.id, library.platform);
  let lastGroup: string | undefined;

  return (
    <details className={`gig-card sev-${meta.severity}`} id={`gig-${c.id}`} open={meta.severity === 'critical' || meta.severity === 'warn'}>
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

        <div className="gig-actions">
          <span className="muted small">{isDup ? `지울 후보 ${exportIds.length}곡` : `${exportIds.length}곡`}을 플레이리스트로:</span>
          <button className="ghost sm" onClick={() => doExport('m3u8')} disabled={!exportIds.length}>
            m3u8
          </button>
          <button className="ghost sm" onClick={() => doExport('xml')} disabled={!exportIds.length}>
            Rekordbox XML
          </button>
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
              <div className="gig-actions">
                <button className="ghost sm" onClick={exportMerged}>
                  합친 Rekordbox XML 내려받기
                </button>
                {library.platform !== 'rekordbox' && <span className="muted small">지금은 Rekordbox XML로만 내보낼 수 있어요.</span>}
              </div>
            )}
          </div>
        )}
        {note && <p className="muted small gig-note">{note}</p>}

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
          <button className="ghost sm" onClick={() => setLimit((l) => l + PAGE * 3)}>
            {(rows.length - limit).toLocaleString()}개 더 보기
          </button>
        )}
      </div>
    </details>
  );
}

const severityRank = (i: Issue) => ({ critical: 0, warn: 1, tidy: 2, tip: 3 })[i.severity];
