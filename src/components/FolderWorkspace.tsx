/**
 * 음원 폴더를 쓰기 권한으로 열고, 바꿀 내용을 미리 보여 준 뒤 확인을 받아 원본에 쓰는 화면(Chrome·Edge).
 * 쓰기 전에 원본을 백업 폴더에 복사하고, 되돌리기 기록을 남긴다.
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { audioSession, sharedAnalyzer } from '../lib/audio/session';
import { DEFAULT_ENERGY_WEIGHTS, type EnergyWeights } from '../lib/audio/structure';
import { tagsFromAnalysis, type AnalysisTags } from '../lib/audio/tag-write';
import { applyTagChanges, BACKUP_DIR, listJournals, saveJournal, undoJournal, updateJournal, type Journal } from '../lib/fs/apply';
import { ensurePermission, forgetFolder, pickFolder, recallFolder, rememberFolder, scanFolder, type DirHandleLike, type FolderEntry, type ScanProgress } from '../lib/fs/folder';
import { reviewPlan, summarizePlan, type Change, type Reviewed } from '../lib/fs/plan';
import { createBatch, etaSec } from '../lib/fs/batch-analyze';
import { readFileTags } from '../lib/fs/rename';
import { toCamelot } from '../lib/library/keys';
import type { ParsedLibrary } from '../lib/library/types';
import { loadEnergyWeights } from '../lib/store/db';
import { CleanupPanel } from './CleanupPanel';
import { DupesPanel } from './DupesPanel';
import { ReconcilePanel } from './ReconcilePanel';
import { TidyFilesPanel } from './TidyFilesPanel';
import { RenamePanel, type AnalyzedValues } from './RenamePanel';

/* 화면을 떠났다 돌아와도 남도록 컴포넌트 밖에 둔다(새로 고침하면 폴더만 기억하고 목록은 다시 훑는다). */
let kept: { dir?: DirHandleLike; entries: FolderEntry[] } = { entries: [] };
/** 분석에 넘긴 File → 폴더 안 경로. 분석 결과를 다시 폴더 파일에 잇는 데 쓴다. */
const pathOfFile = new WeakMap<File, string>();
/** 경로 → 지금 파일에 들어 있는 키·에너지(파일 크기·수정 시각이 같을 때만 다시 쓴다) */
const beforeCache = new Map<string, { stamp: string; tags: AnalysisTags }>();

/** 폴더 전체 분석(화면을 떠나도 계속 돈다) */
const batch = createBatch({ analyze: (f) => sharedAnalyzer().analyze(f, () => undefined), readTags: readFileTags });
const PREVIEW_ROWS = 500;
const KEEP_KEY = 'crate-reader-keep-existing-tags';
const clock = (sec: number) => (sec >= 3600 ? `${Math.floor(sec / 3600)}시간 ${Math.round((sec % 3600) / 60)}분` : sec >= 60 ? `${Math.round(sec / 60)}분` : `${sec}초`);

type Access = 'none' | 'remembered' | 'granted';
const stamp = (e: FolderEntry) => `${e.size}:${e.lastModified}`;
const show = (t: AnalysisTags, k: keyof AnalysisTags) => (t[k] === undefined || t[k] === '' ? '—' : String(t[k]));
const STATUS: Record<Reviewed['status'], string> = { ready: '바뀜', unchanged: '그대로', blocked: '막힘' };

export function FolderWorkspace({ library }: { library?: ParsedLibrary }) {
  const [mode, setMode] = useState<'tags' | 'tidy' | 'rename' | 'dupes' | 'reconcile'>('tags');
  const [undoCount, setUndoCount] = useState(0); // 되돌리면 이름 바꾸기 패널의 지난 결과를 지운다
  const [dir, setDir] = useState(kept.dir);
  const [access, setAccess] = useState<Access>(kept.dir ? 'granted' : 'none');
  const [entries, setEntries] = useState(kept.entries);
  const [progress, setProgress] = useState<ScanProgress>();
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [weights, setWeights] = useState<EnergyWeights>(DEFAULT_ENERGY_WEIGHTS);
  const [before, setBefore] = useState(0); // beforeCache가 채워질 때마다 다시 그리기
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const items = useSyncExternalStore(audioSession.subscribe, audioSession.get);
  const batchState = useSyncExternalStore(batch.subscribe, batch.get);
  const [skipTagged, setSkipTagged] = useState(true);
  /** 이미 들어 있는 키·에너지는 덮어쓰지 않기(기본 켬, 이 브라우저에 기억) */
  const [keepExisting, setKeepExisting] = useState(() => { try { return localStorage.getItem(KEEP_KEY) !== '0'; } catch { return true; } });
  const toggleKeep = (on: boolean) => { setKeepExisting(on); try { localStorage.setItem(KEEP_KEY, on ? '1' : '0'); } catch { /* 이번만 */ } };
  const [backup, setBackup] = useState(true);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState<string>(); // 적용·되돌리기 중 진행 문구
  const [report, setReport] = useState<{ ok: string; problems: string[] }>();
  const [journals, setJournals] = useState<Journal[]>([]);
  const refreshJournals = () => listJournals().then(setJournals);
  useEffect(() => { refreshJournals(); }, []);

  useEffect(() => { kept = { dir, entries }; }, [dir, entries]);
  useEffect(() => { loadEnergyWeights<EnergyWeights>().then((w) => w && setWeights(w)); }, []);
  // 지난번에 연 폴더를 기억해 둔다. 권한은 페이지를 열 때마다 브라우저가 다시 묻는다.
  useEffect(() => {
    if (kept.dir) return;
    recallFolder().then(async (d) => {
      if (!d) return;
      setDir(d);
      const granted = await ensurePermission(d, 'readwrite', false);
      setAccess(granted ? 'granted' : 'remembered');
      if (granted) await scan(d); // 이미 허용된 상태(같은 세션 안 새로 고침 등)면 바로 다시 훑는다
    }).catch(() => setAccess('none'));
  }, []);

  const scan = async (d: DirHandleLike) => {
    setError(''); setProgress({ files: 0, folders: 0 }); setPicked(new Set()); setExcluded(new Set());
    try {
      setEntries(await scanFolder(d, setProgress));
    } catch (e) {
      setError(e instanceof Error ? e.message : '폴더를 읽지 못했습니다.');
    } finally {
      setProgress(undefined);
    }
  };
  const open = async () => {
    setError('');
    try {
      const d = await pickFolder();
      if (!d) return;
      if (!(await ensurePermission(d, 'readwrite'))) { setError('쓰기 권한을 받지 못했습니다. 목록만 보려면 아래 "목록만 보기"를 쓰세요.'); return; }
      setDir(d); setAccess('granted'); await rememberFolder(d); await scan(d);
    } catch (e) { setError(e instanceof Error ? e.message : '폴더를 열지 못했습니다.'); }
  };
  const reopen = async () => {
    if (!dir) return;
    if (!(await ensurePermission(dir, 'readwrite'))) { setError('권한을 받지 못했습니다. 폴더를 다시 골라 주세요.'); return; }
    setAccess('granted'); await scan(dir);
  };
  const forget = async () => {
    await forgetFolder();
    setDir(undefined); setAccess('none'); setEntries([]); setPicked(new Set());
  };

  const visible = useMemo(() => {
    const q = query.toLocaleLowerCase();
    return q ? entries.filter((e) => e.path.toLocaleLowerCase().includes(q)) : entries;
  }, [entries, query]);
  const analyze = async () => {
    const chosen = entries.filter((e) => picked.has(e.path));
    const files = await Promise.all(chosen.map(async (e) => { const f = await e.handle.getFile(); pathOfFile.set(f, e.path); return f; }));
    audioSession.add(files);
  };

  // 분석이 끝난 곡 → 폴더 안 경로와 쓸 값
  const analyzed = useMemo(() => {
    const byPath = new Map(entries.map((e) => [e.path, e]));
    const out: { entry: FolderEntry; after: AnalysisTags }[] = [];
    for (const it of items) {
      const path = pathOfFile.get(it.file);
      const entry = path ? byPath.get(path) : undefined;
      if (!entry || !it.result) continue;
      out.push({ entry, after: tagsFromAnalysis(it.result, weights) });
    }
    // 폴더 전체 분석 결과(곡 골라 분석한 결과가 있으면 그쪽을 쓴다)
    const seen = new Set(out.map((a) => a.entry.path));
    for (const entry of entries) {
      const r = seen.has(entry.path) ? undefined : batch.resultOf(entry);
      if (r) out.push({ entry, after: tagsFromAnalysis(r, weights) });
    }
    return out;
  }, [items, entries, weights, batchState]);

  const analyzedValues = useMemo((): AnalyzedValues => {
    const byPath = new Set(entries.map((e) => e.path));
    const m: AnalyzedValues = new Map();
    for (const it of items) {
      const path = pathOfFile.get(it.file);
      if (!path || !byPath.has(path) || !it.result) continue;
      m.set(path, { camelot: it.result.key?.camelot, bpm: it.result.tempo?.bpm, energy: tagsFromAnalysis(it.result, weights).energy });
    }
    for (const e of entries) {
      const r = m.has(e.path) ? undefined : batch.resultOf(e);
      if (r) m.set(e.path, { camelot: r.key?.camelot, bpm: r.bpm, energy: tagsFromAnalysis(r, weights).energy });
    }
    return m;
  }, [items, entries, weights, batchState]);
  const pickedEntries = useMemo(() => entries.filter((e) => picked.has(e.path)), [entries, picked]);

  // "바꾸기 전" 값은 파일을 읽어서 채운다(분석한 곡만, 한 번씩)
  useEffect(() => {
    let live = true;
    (async () => {
      for (const a of analyzed) {
        const c = beforeCache.get(a.entry.path);
        if (c?.stamp === stamp(a.entry)) continue;
        // 분석에 넘긴 File은 그 시점의 사본이라, 원본을 고친 뒤에는 폴더에서 다시 읽는다(태그 부분만)
        let tags: AnalysisTags = {};
        try { const t = await readFileTags(await a.entry.handle.getFile()); tags = { key: t.key, energy: t.energy }; } catch { /* 읽을 수 없으면 빈 값 */ }
        beforeCache.set(a.entry.path, { stamp: stamp(a.entry), tags });
        if (live) setBefore((n) => n + 1);
      }
    })();
    return () => { live = false; };
  }, [analyzed]);

  /** 경로 → 기존 값과 분석 값이 다른 칸(덮어쓰지 않기를 켜면 기존 값을 남긴다) */
  const { reviewed, differ } = useMemo(() => {
    const changes: Change[] = [];
    const differ = new Map<string, { key?: string; energy?: number }>();
    for (const a of analyzed) {
      const c = beforeCache.get(a.entry.path);
      if (c?.stamp !== stamp(a.entry)) continue; // 아직 읽는 중
      const hasKey = !!c.tags.key, hasEnergy = c.tags.energy !== undefined;
      const d: { key?: string; energy?: number } = {};
      if (hasKey && a.after.key && toCamelot(c.tags.key) !== toCamelot(a.after.key)) d.key = a.after.key;
      if (hasEnergy && a.after.energy !== undefined && c.tags.energy !== a.after.energy) d.energy = a.after.energy;
      if (d.key || d.energy !== undefined) differ.set(a.entry.path, d);
      // 덮어쓰지 않기: 기존 값이 있는 칸은 그 값을 그대로 "쓸 값"으로 둔다 → 두 칸 다 있으면 "그대로"
      const after = keepExisting
        ? { key: hasKey ? c.tags.key : a.after.key, energy: hasEnergy ? c.tags.energy : a.after.energy }
        : a.after;
      changes.push({ kind: 'tags', path: a.entry.path, before: c.tags, after });
    }
    return { reviewed: reviewPlan(changes, entries.map((e) => e.path)), differ };
  }, [analyzed, entries, before, keepExisting]);
  const summary = summarizePlan(reviewed);
  const chosenPaths = reviewed.filter((r) => r.status === 'ready' && !excluded.has(r.change.path)).map((r) => r.change.path);
  const chosen = chosenPaths.length;
  const folderJournals = journals.filter((j) => j.rootName === dir?.name).slice(0, 5);

  const apply = async () => {
    if (!dir) return;
    setConfirming(false); setReport(undefined);
    if (!(await ensurePermission(dir, 'readwrite'))) { setError('쓰기 권한을 받지 못해 적용하지 않았습니다.'); return; }
    const byPath = new Map(analyzed.map((a) => [a.entry.path, a]));
    const work = chosenPaths.map((p) => byPath.get(p)!).filter(Boolean);
    setBusy(`쓰는 중… 0/${work.length}`);
    try {
      const res = await applyTagChanges(dir, work, { backup, onProgress: (d, t) => setBusy(`쓰는 중… ${d}/${t}`) });
      if (res.journal) await saveJournal(res.journal);
      setReport({
        ok: `${res.done.length}곡에 썼습니다.${res.journal ? ` 원본은 ${BACKUP_DIR}/${res.journal.id} 폴더에 백업했습니다.` : ' 백업 없이 썼습니다.'}`,
        problems: res.failed.map((f) => `${f.path}: ${f.reason}`),
      });
      await refreshJournals();
      await scan(dir);
    } catch (e) {
      setError(e instanceof Error ? e.message : '적용하지 못했습니다.');
    } finally { setBusy(undefined); }
  };
  const undo = async (j: Journal) => {
    setReport(undefined);
    if (!(await ensurePermission(j.root, 'readwrite'))) { setError('권한을 받지 못해 되돌리지 않았습니다.'); return; }
    setBusy('되돌리는 중…');
    try {
      const res = await undoJournal(j);
      setUndoCount((n) => n + 1);
      await updateJournal(j, j.items.filter((it) => res.skipped.some((s) => s.path === it.path)));
      setReport({ ok: `${res.restored.length}곡을 적용 전으로 되돌렸습니다.`, problems: res.skipped.map((s) => `${s.path}: ${s.reason}`) });
      await refreshJournals();
      if (dir) await scan(dir);
    } catch (e) {
      setError(e instanceof Error ? e.message : '되돌리지 못했습니다.');
    } finally { setBusy(undefined); }
  };
  const waiting = analyzed.length - reviewed.length;

  return <section className="au-card fw">
    <div className="fw-head">
      <div>
        <h2>폴더에 직접 고치기 <span className="muted small">Chrome·Edge</span></h2>
        <p className="small muted">폴더를 쓰기 권한으로 엽니다. 파일은 이 컴퓨터 밖으로 나가지 않고, 바꿀 내용을 아래 미리보기에서 확인하기 전에는 아무것도 쓰지 않습니다.</p>
      </div>
      <div className="fw-actions">
        {access === 'remembered' && dir && <button className="btn-acc" onClick={reopen}>“{dir.name}” 다시 열기</button>}
        <button className={access === 'remembered' ? 'ghost' : 'btn-acc'} onClick={open} disabled={!!progress}>{dir ? '다른 폴더 열기' : '폴더 열어서 고치기'}</button>
        {access === 'granted' && dir && <button className="ghost sm" onClick={() => scan(dir)} disabled={!!progress}>다시 훑기</button>}
        {dir && <button className="ghost sm" onClick={forget}>폴더 잊기</button>}
      </div>
    </div>
    {access === 'granted' && dir && <p className="small" role="status">
      <b>{dir.name}</b> · 쓰기 허용됨
      {progress ? ` · 훑는 중… 폴더 ${progress.folders.toLocaleString()}개, 음원 ${progress.files.toLocaleString()}개` : ` · 음원 ${entries.length.toLocaleString()}개`}
    </p>}
    {access === 'remembered' && <p className="small muted">지난번에 연 폴더를 기억하고 있어요. 브라우저가 권한을 다시 물어봅니다.</p>}
    {error && <p className="small warn" role="alert">{error}</p>}

    {entries.length > 0 && !progress && <>
      <div className="fw-actions">
        <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="파일명 또는 폴더명" aria-label="경로 검색" />
        <button className="ghost sm" onClick={() => setPicked((p) => new Set([...p, ...visible.map((e) => e.path)]))}>검색 결과 전체 선택</button>
        <button className="ghost sm" onClick={() => setPicked((p) => { const n = new Set(p); visible.forEach((e) => n.delete(e.path)); return n; })}>선택 해제</button>
        <button className="btn-acc" onClick={analyze} disabled={!picked.size}>선택한 곡 분석 ({picked.size.toLocaleString()})</button>
      </div>
      <div className="fw-list">
        {visible.slice(0, 500).map((e) => <label key={e.path}>
          <input type="checkbox" checked={picked.has(e.path)} onChange={(ev) => { const on = ev.target.checked; setPicked((p) => { const n = new Set(p); on ? n.add(e.path) : n.delete(e.path); return n; }); }} />
          <span>{e.path}</span><span className="muted small">{(e.size / 1048576).toFixed(1)} MB</span>
        </label>)}
      </div>
      {visible.length > 500 && <p className="small muted">검색 결과 {visible.length.toLocaleString()}곡 중 처음 500곡만 보여 줍니다. 전체 선택은 모든 검색 결과에 적용됩니다.</p>}
    </>}

    {/* 다시 훑는 동안에도 패널을 유지한다(적용 결과·내보내기 안내가 사라지지 않게) */}
    {entries.length > 0 && dir && <div className="fw-tabs" role="tablist">
      <button role="tab" aria-selected={mode === 'tags'} className={mode === 'tags' ? 'on' : ''} onClick={() => setMode('tags')}>키·에너지 태그 쓰기</button>
      <button role="tab" aria-selected={mode === 'tidy'} className={mode === 'tidy' ? 'on' : ''} onClick={() => setMode('tidy')}>태그 정리</button>
      <button role="tab" aria-selected={mode === 'rename'} className={mode === 'rename' ? 'on' : ''} onClick={() => setMode('rename')}>파일명 바꾸기</button>
      <button role="tab" aria-selected={mode === 'dupes'} className={mode === 'dupes' ? 'on' : ''} onClick={() => setMode('dupes')}>중복 정리</button>
      <button role="tab" aria-selected={mode === 'reconcile'} className={mode === 'reconcile' ? 'on' : ''} onClick={() => setMode('reconcile')}>라이브러리 대조</button>
    </div>}

    {mode === 'tidy' && dir && entries.length > 0 &&
      <TidyFilesPanel resetKey={undoCount} dir={dir} entries={entries} targets={pickedEntries}
        onApplied={async () => { await refreshJournals(); await scan(dir); }} />}

    {mode === 'reconcile' && dir && entries.length > 0 && <ReconcilePanel dirName={dir.name} entries={entries} library={library} />}

    {mode === 'dupes' && dir && entries.length > 0 &&
      <DupesPanel resetKey={undoCount} dir={dir} entries={entries} library={library}
        onApplied={async () => { await refreshJournals(); await scan(dir); }} />}

    {mode === 'rename' && dir && entries.length > 0 &&
      <RenamePanel resetKey={undoCount} dir={dir} entries={entries} targets={pickedEntries} analyzed={analyzedValues} library={library}
        onApplied={async () => { await refreshJournals(); await scan(dir); }} />}

    {mode === 'tags' && entries.length > 0 && <div className="fw-batch">
      <div className="fw-actions">
        {!batchState.running
          ? <button className="btn-acc" onClick={() => { setReport(undefined); batch.run(entries, { skipTagged }); }} disabled={!!busy || !!progress}>
            폴더 전체 분석 ({entries.length.toLocaleString()}곡)</button>
          : <button className="ghost" onClick={() => batch.stop()} disabled={batchState.stopping}>{batchState.stopping ? '지금 곡이 끝나면 멈춰요…' : '멈추기'}</button>}
        <label className="small"><input type="checkbox" checked={skipTagged} disabled={batchState.running} onChange={(e) => setSkipTagged(e.target.checked)} /> 이미 키·에너지 태그가 있는 곡은 건너뛰기</label>
      </div>
      {batchState.total > 0 && <>
        <progress max={batchState.total} value={batchState.done + batchState.skipped + batchState.failed.length} />
        <p className="small" role="status">
          {batchState.running ? '분석 중' : batchState.done + batchState.skipped + batchState.failed.length < batchState.total ? '멈춤' : '끝'} ·
          {' '}{(batchState.done + batchState.skipped + batchState.failed.length).toLocaleString()}/{batchState.total.toLocaleString()}
          {' '}(분석 {batchState.done.toLocaleString()} · 건너뜀 {batchState.skipped.toLocaleString()} · 실패 <span className={batchState.failed.length ? 'warn' : ''}>{batchState.failed.length}</span>)
          {batchState.running && (etaSec(batchState) !== undefined ? ` · 남은 시간 약 ${clock(etaSec(batchState)!)}` : ' · 남은 시간 계산 중')}
          {batchState.current && <span className="muted"> · {batchState.current}</span>}
        </p>
        {batchState.failed.length > 0 && <details className="small"><summary>실패한 곡 {batchState.failed.length}곡</summary>
          <ul>{batchState.failed.slice(0, 200).map((f) => <li key={f.path}>{f.path} <span className="muted">· {f.reason}</span></li>)}</ul></details>}
      </>}
      <p className="small muted">한 곡씩 이 컴퓨터에서 분석해요(곡당 수 초~수십 초). 이 탭을 닫으면 멈추지만, 다시 돌리면 이미 분석한 곡은 저장된 결과로 바로 넘어가요. 분석이 끝난 곡부터 아래 미리보기에 나오고, 확인한 뒤에만 파일에 씁니다. 목록에서 몇 곡만 골라 "선택한 곡 분석"을 써도 돼요.</p>
    </div>}

    {mode === 'tags' && (reviewed.length > 0 || waiting > 0) && <div className="fw-preview">
      <h3>바뀔 내용 미리보기</h3>
      <p className="small">
        바뀜 <b>{summary.ready}</b> · 그대로 {summary.unchanged} · 막힘 <span className={summary.blocked ? 'warn' : ''}>{summary.blocked}</span>
        {waiting > 0 && ` · 지금 태그 읽는 중 ${waiting}곡`}
      </p>
      <table className="fw-table">
        <thead><tr><th></th><th>파일</th><th>키</th><th>에너지</th><th>상태</th></tr></thead>
        <tbody>{reviewed.slice(0, PREVIEW_ROWS).map((r) => {
          const c = r.change;
          if (c.kind !== 'tags') return null;
          const on = r.status === 'ready' && !excluded.has(c.path);
          return <tr key={c.path} className={`fw-${r.status}`}>
            <td><input type="checkbox" checked={on} disabled={r.status !== 'ready'} aria-label={`${c.path} 적용`}
              onChange={(ev) => { const v = ev.target.checked; setExcluded((x) => { const n = new Set(x); v ? n.delete(c.path) : n.add(c.path); return n; }); }} /></td>
            <td className="fw-path">{c.path}</td>
            <td>{diff(show(c.before, 'key'), show(c.after, 'key'))}</td>
            <td>{diff(show(c.before, 'energy'), show(c.after, 'energy'))}</td>
            <td>{STATUS[r.status]}{[...r.problems, ...r.notes].map((m) => <div key={m} className="small muted">{m}</div>)}
              {differ.get(c.path) && <div className="small warn">{keepExisting ? '기존 값 유지' : '기존 값과 다름'} · 분석: {[differ.get(c.path)!.key, differ.get(c.path)!.energy !== undefined && `에너지 ${differ.get(c.path)!.energy}`].filter(Boolean).join(', ')}</div>}</td>
          </tr>;
        })}</tbody>
      </table>
      <label className="small"><input type="checkbox" checked={keepExisting} onChange={(e) => toggleKeep(e.target.checked)} /> 이미 들어 있는 키·에너지는 덮어쓰지 않기(빈 칸만 채우기)</label>
      {differ.size > 0 && <p className="small warn">기존 태그와 분석 결과가 다른 곡이 {differ.size.toLocaleString()}곡 있어요. {keepExisting ? '지금은 기존 값을 그대로 둡니다(덮어쓰려면 "덮어쓰지 않기" 체크를 끄세요).' : '지금은 분석 값으로 덮어씁니다. 곡마다 확인하고, 기존 값을 남길 곡은 체크를 빼세요.'} 키 분석은 곡에 따라 틀릴 수 있어요.</p>}
      {reviewed.length > PREVIEW_ROWS && <p className="small muted">{reviewed.length.toLocaleString()}곡 중 처음 {PREVIEW_ROWS}곡만 보여 줍니다. 적용은 체크된 전체("바뀜" {chosen.toLocaleString()}곡)에 됩니다.</p>}
      {!confirming ? <div className="fw-actions">
        <button className="btn-acc" onClick={() => setConfirming(true)} disabled={!chosen || !!busy || !!progress || batchState.running}>원본에 적용 ({chosen}곡)</button>
        <label className="small"><input type="checkbox" checked={backup} onChange={(e) => setBackup(e.target.checked)} /> 쓰기 전에 원본 백업(되돌리기 가능)</label>
      </div> : <div className="fw-confirm" role="alertdialog" aria-label="적용 확인">
        <p><b>{chosen}곡</b>의 원본 파일에 키·에너지 태그를 씁니다. 오디오와 다른 태그는 그대로 둡니다.</p>
        <p className="small">{backup
          ? <>원본은 먼저 <b>{dir?.name}/{BACKUP_DIR}</b> 폴더에 복사해 둡니다(곡 크기만큼 공간이 더 듭니다). 아래 기록에서 되돌릴 수 있어요.</>
          : <span className="warn">백업 없이 씁니다. 되돌릴 수 없어요.</span>}</p>
        <p className="small muted">DJ 앱에 이미 등록된 곡은 앱에서 태그를 다시 읽어야 바뀐 값이 보입니다.</p>
        <div className="fw-actions">
          <button className="btn-acc" onClick={apply}>적용하기</button>
          <button className="ghost" onClick={() => setConfirming(false)}>취소</button>
        </div>
      </div>}
    </div>}

    {busy && <p className="small" role="status">{busy}</p>}
    {report && <div className="fw-report" role="status">
      {report.ok && <p className="small ok">{report.ok}</p>}
      {report.problems.length > 0 && <ul className="small warn">{report.problems.map((p) => <li key={p}>{p}</li>)}</ul>}
    </div>}

    {folderJournals.length > 0 && <div className="fw-journal">
      <h3>적용 기록</h3>
      {folderJournals.map((j) => <div key={j.id} className="fw-actions">
        <span className="small">{new Date(j.at).toLocaleString()} · {j.items[0]?.kind === 'rename' ? `이름 바꾸기 ${j.items.length}곡` : j.items[0]?.kind === 'trash' ? `휴지통으로 옮기기 ${j.items.length}개` : `태그 쓰기 ${j.items.length}곡 · 백업 ${BACKUP_DIR}/${j.id}`}</span>
        <button className="ghost sm" onClick={() => undo(j)} disabled={!!busy}>되돌리기</button>
      </div>)}
      <p className="small muted">이름 바꾸기는 원래 이름으로, 휴지통으로 옮긴 파일은 원래 자리로, 태그 쓰기는 백업으로 되돌립니다(되돌린 곡의 백업은 지워요). 적용한 뒤 다른 프로그램이 고친 파일은 되돌리지 않고 알려 드려요. 백업·휴지통 폴더는 확인이 끝나면 아래 "정리용 폴더 비우기"에서 비울 수 있어요.</p>
    </div>}

    {dir && access === 'granted' && <CleanupPanel dir={dir} journals={journals.filter((j) => j.rootName === dir.name)} refreshKey={entries}
      onDone={refreshJournals} />}
  </section>;
}

function diff(a: string, b: string) {
  return a === b || b === '—' ? <span className="muted">{a}</span> : <span><s className="muted">{a}</s> → <b>{b}</b></span>;
}
