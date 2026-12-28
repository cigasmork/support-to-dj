/**
 * 고른 곡의 파일 이름을 태그로 다시 짓는 패널. 미리보기 → 확인 → 같은 폴더 안에서 이름만 바꾼다.
 * 불러온 DJ 라이브러리에 있는 곡이면 경로가 끊긴다고 알리고, 새 경로로 바꾼 XML/NML을 내보낼 수 있게 한다.
 */
import { useEffect, useMemo, useState } from 'react';
import { applyRenames, saveJournal } from '../lib/fs/apply';
import { ensurePermission, type DirHandleLike, type FolderEntry } from '../lib/fs/folder';
import { matchLibraryTracks, withNewFileName } from '../lib/fs/library-paths';
import { reviewPlan, type Reviewed } from '../lib/fs/plan';
import { PRESETS, readNameInfo, renderName, TOKENS, type NameInfo } from '../lib/fs/rename';
import type { ParsedLibrary, Track } from '../lib/library/types';
import { ExportButtons } from './ExportButtons';

/** 분석 결과에서 온 값(태그가 비어 있을 때 채운다) */
export type AnalyzedValues = Map<string, Pick<NameInfo, 'camelot' | 'bpm' | 'energy'>>;

const infoCache = new Map<string, { stamp: string; info: NameInfo }>();
const stamp = (e: FolderEntry) => `${e.size}:${e.lastModified}`;
const TEMPLATE_KEY = 'crate-reader-rename-template';
const TOKEN_LABEL: Record<string, string> = Object.fromEntries(TOKENS.map((t) => [t.token, t.label]));

function loadTemplate() {
  try { return localStorage.getItem(TEMPLATE_KEY) || PRESETS[0].template; } catch { return PRESETS[0].template; }
}

type Row = Reviewed & { entry: FolderEntry; to?: string };

export function RenamePanel({ resetKey, dir, entries, targets, analyzed, library, onApplied }: {
  /** 바뀌면 지난 결과와 내보내기 안내를 지운다(되돌리기 뒤) */
  resetKey: number;
  dir: DirHandleLike;
  entries: FolderEntry[];
  /** 이름을 바꿀 곡(위 목록에서 고른 곡) */
  targets: FolderEntry[];
  analyzed: AnalyzedValues;
  library?: ParsedLibrary;
  /** 적용·되돌리기 뒤 폴더를 다시 훑고 기록을 새로 읽게 한다 */
  onApplied: () => Promise<void>;
}) {
  const [template, setTemplate] = useState(loadTemplate);
  const [useAnalysis, setUseAnalysis] = useState(true);
  const [loaded, setLoaded] = useState(0);
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState<string>();
  const [report, setReport] = useState<{ ok: string; problems: string[] }>();
  const [exportTracks, setExportTracks] = useState<Track[]>();

  useEffect(() => { setReport(undefined); setExportTracks(undefined); }, [resetKey]);
  useEffect(() => { try { localStorage.setItem(TEMPLATE_KEY, template); } catch { /* 저장 못 해도 이번엔 쓴다 */ } }, [template]);
  // 고른 곡의 태그를 읽는다(파일마다 한 번, 바뀌면 다시)
  useEffect(() => {
    let live = true;
    (async () => {
      for (const e of targets) {
        if (infoCache.get(e.path)?.stamp === stamp(e)) continue;
        let info: NameInfo = { name: e.name.replace(/\.[^.]+$/, '') };
        try { info = await readNameInfo(await e.handle.getFile()); } catch { /* 지금 이름만 */ }
        infoCache.set(e.path, { stamp: stamp(e), info });
        if (live) setLoaded((n) => n + 1);
      }
    })();
    return () => { live = false; };
  }, [targets]);

  const rows = useMemo((): Row[] => {
    const ready: { entry: FolderEntry; to: string }[] = [];
    const bad: Row[] = [];
    for (const e of targets) {
      const c = infoCache.get(e.path);
      if (c?.stamp !== stamp(e)) continue;
      const a = useAnalysis ? analyzed.get(e.path) : undefined;
      const info = { ...c.info, camelot: c.info.camelot ?? a?.camelot, bpm: c.info.bpm ?? a?.bpm, energy: c.info.energy ?? a?.energy };
      const r = renderName(template, info, /\.[^.]+$/.exec(e.name)?.[0] ?? '');
      if ('name' in r) ready.push({ entry: e, to: r.name });
      else bad.push({ entry: e, change: { kind: 'rename', path: e.path, to: '' }, status: 'blocked', notes: [],
        problems: ['missing' in r ? `태그에 없는 값: ${r.missing.map((m) => TOKEN_LABEL[m] ?? m).join(', ')}` : r.error] });
    }
    const reviewed = reviewPlan(ready.map(({ entry, to }) => ({ kind: 'rename' as const, path: entry.path, to })), entries.map((e) => e.path));
    return [...reviewed.map((r, i) => ({ ...r, entry: ready[i].entry, to: ready[i].to })), ...bad].sort((x, y) => x.entry.path.localeCompare(y.entry.path));
  }, [targets, entries, template, useAnalysis, analyzed, loaded]);

  const waiting = targets.length - rows.length;
  const chosen = rows.filter((r) => r.status === 'ready' && !excluded.has(r.entry.path));
  const count = { ready: rows.filter((r) => r.status === 'ready').length, unchanged: rows.filter((r) => r.status === 'unchanged').length, blocked: rows.filter((r) => r.status === 'blocked').length };
  // chosen은 매번 새 배열이라 경로 목록 문자열로 다시 계산 여부를 정한다
  const inLibrary = useMemo(
    () => (library ? matchLibraryTracks(library.tracks, dir.name, chosen.map((r) => r.entry.path)) : new Map<string, Track>()),
    [library, dir, chosen.map((r) => r.entry.path).join('\n')],
  );

  const apply = async () => {
    setConfirming(false); setReport(undefined); setExportTracks(undefined);
    if (!(await ensurePermission(dir, 'readwrite'))) { setReport({ ok: '', problems: ['쓰기 권한을 받지 못해 바꾸지 않았습니다.'] }); return; }
    const work = chosen.map((r) => ({ entry: r.entry, to: r.to! }));
    setBusy(`이름 바꾸는 중… 0/${work.length}`);
    try {
      const res = await applyRenames(dir, work, { onProgress: (d, t) => setBusy(`이름 바꾸는 중… ${d}/${t}`) });
      if (res.journal) await saveJournal(res.journal);
      const moved = res.done.flatMap((d) => { const t = inLibrary.get(d.from); return t ? [withNewFileName(t, d.to.split('/').pop()!)] : []; });
      setExportTracks(moved.length ? moved : undefined);
      setReport({ ok: `${res.done.length}곡의 이름을 바꿨습니다. 아래 "적용 기록"에서 되돌릴 수 있어요.`, problems: res.failed.map((f) => `${f.path}: ${f.reason}`) });
      setExcluded(new Set());
      await onApplied();
    } catch (e) {
      setReport({ ok: '', problems: [e instanceof Error ? e.message : '이름을 바꾸지 못했습니다.'] });
    } finally { setBusy(undefined); }
  };

  return <div className="fw-preview">
    <h3>파일명 바꾸기</h3>
    <div className="fw-rename-rule">
      <label className="small">이름 규칙 <input value={template} onChange={(e) => setTemplate(e.target.value)} spellCheck={false} aria-label="이름 규칙" /></label>
      <div className="fw-actions">
        {PRESETS.map((p) => <button key={p.template} className={`ghost sm${p.template === template ? ' on' : ''}`} onClick={() => setTemplate(p.template)}>{p.label}</button>)}
      </div>
      <div className="fw-actions small">
        <span className="muted">넣기:</span>
        {TOKENS.map((t) => <button key={t.token} className="ghost sm" onClick={() => setTemplate((s) => `${s}{${t.token}}`)} title={`{${t.token}}`}>{t.label}</button>)}
      </div>
      <p className="small muted">{'{항목}'}은 태그 값으로 바뀌고, 값이 없으면 그 곡은 막힙니다. {'<…>'}로 감싼 부분은 값이 없으면 통째로 빠져요. 예: {'{artist} - {title}< ({camelot})>'} · 확장자와 폴더는 그대로 둡니다.</p>
      <label className="small"><input type="checkbox" checked={useAnalysis} onChange={(e) => setUseAnalysis(e.target.checked)} /> 태그에 키·BPM·에너지가 없으면 분석한 값으로 채우기</label>
    </div>

    {!targets.length ? <p className="small muted">위 목록에서 이름을 바꿀 곡을 고르세요.</p> : <>
      <p className="small">
        바뀜 <b>{count.ready}</b> · 그대로 {count.unchanged} · 막힘 <span className={count.blocked ? 'warn' : ''}>{count.blocked}</span>
        {waiting > 0 && ` · 태그 읽는 중 ${waiting}곡`}
      </p>
      <table className="fw-table">
        <thead><tr><th></th><th>지금 이름</th><th>새 이름</th><th>상태</th></tr></thead>
        <tbody>{rows.slice(0, 500).map((r) => {
          const on = r.status === 'ready' && !excluded.has(r.entry.path);
          const folder = r.entry.path.slice(0, r.entry.path.length - r.entry.name.length);
          return <tr key={r.entry.path} className={`fw-${r.status}`}>
            <td><input type="checkbox" checked={on} disabled={r.status !== 'ready'} aria-label={`${r.entry.path} 이름 바꾸기`}
              onChange={(ev) => { const v = ev.target.checked; setExcluded((x) => { const n = new Set(x); v ? n.delete(r.entry.path) : n.add(r.entry.path); return n; }); }} /></td>
            <td className="fw-path">{folder && <span className="muted">{folder}</span>}{r.entry.name}</td>
            <td className="fw-path">{r.to && r.status !== 'unchanged' ? <b>{r.to}</b> : <span className="muted">{r.to ?? '—'}</span>}</td>
            <td>{{ ready: '바뀜', unchanged: '그대로', blocked: '막힘' }[r.status]}
              {r.problems.map((m) => <div key={m} className="small muted">{m}</div>)}
              {r.status === 'ready' && inLibrary.has(r.entry.path) && <div className="small warn">라이브러리에 있는 곡</div>}</td>
          </tr>;
        })}</tbody>
      </table>
      {rows.length > 500 && <p className="small muted">{rows.length.toLocaleString()}곡 중 처음 500곡만 보여 줍니다. 적용은 전체에 됩니다.</p>}
      {inLibrary.size > 0 && <p className="small warn">불러온 {library?.platform} 라이브러리에 있는 곡 {inLibrary.size}곡의 경로가 바뀝니다. DJ 앱에서는 이 곡들이 "파일 없음"이 될 수 있어요. 바꾼 뒤 새 경로를 넣은 XML/NML을 내려받을 수 있게 해 드릴게요.</p>}
      {!library && count.ready > 0 && <p className="small muted">DJ 앱 라이브러리에 등록된 곡이면 경로가 끊길 수 있어요. 라이브러리 화면에서 XML/NML을 먼저 불러오면 어떤 곡이 영향을 받는지 알려 드려요.</p>}

      {!confirming ? <div className="fw-actions">
        <button className="btn-acc" onClick={() => setConfirming(true)} disabled={!chosen.length || !!busy}>이름 바꾸기 ({chosen.length}곡)</button>
      </div> : <div className="fw-confirm" role="alertdialog" aria-label="이름 바꾸기 확인">
        <p><b>{chosen.length}곡</b>의 파일 이름을 바꿉니다. 같은 폴더 안에서 이름만 바뀌고 내용은 그대로예요.</p>
        <p className="small">되돌리기 기록을 남깁니다. 브라우저에 따라 이름 바꾸기 대신 "새 이름으로 복사 후 원래 파일 삭제"로 처리될 수 있어서, 잠깐 곡 크기만큼 공간이 더 들고 파일의 수정 시각이 바뀔 수 있어요.</p>
        {inLibrary.size > 0 && <p className="small warn">라이브러리에 있는 {inLibrary.size}곡은 DJ 앱에서 경로를 다시 잡아야 합니다.</p>}
        <div className="fw-actions">
          <button className="btn-acc" onClick={apply}>바꾸기</button>
          <button className="ghost" onClick={() => setConfirming(false)}>취소</button>
        </div>
      </div>}
    </>}

    {busy && <p className="small" role="status">{busy}</p>}
    {report && <div className="fw-report" role="status">
      {report.ok && <p className="small ok">{report.ok}</p>}
      {report.problems.length > 0 && <ul className="small warn">{report.problems.map((p) => <li key={p}>{p}</li>)}</ul>}
    </div>}
    {exportTracks && library && <div className="fw-confirm">
      <p className="small">라이브러리에 있던 <b>{exportTracks.length}곡</b>을 새 경로로 바꾼 파일이에요. 큐·그리드·태그는 라이브러리에서 읽은 그대로 들어갑니다.</p>
      <ExportButtons
        platform={library.platform}
        formats={['rekordbox', 'traktor']}
        label="새 경로로"
        job={() => ({ baseName: '파일명 바꾸기', playlists: [{ name: '파일명 바꾸기', trackIds: exportTracks.map((t) => t.id) }], tracks: new Map(exportTracks.map((t) => [t.id, t])), sourcePlatform: library.platform, folder: 'Crate reader' })}
      />
      <p className="small muted">Traktor는 Import Another Collection, Rekordbox는 XML 불러오기로 새 경로의 곡을 넣을 수 있어요. 예전 경로 항목은 "파일 없음"으로 남을 수 있으니 확인 후 정리하세요. 실제 앱에서 큐가 함께 옮겨지는지는 아직 직접 확인하지 못했어요.</p>
    </div>}
  </div>;
}
