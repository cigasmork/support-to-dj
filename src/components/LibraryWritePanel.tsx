/**
 * "태그·장르 정리"에서 고른 변경을 음악 파일에 직접 쓴다.
 * 폴더 열기 → 라이브러리 곡과 파일 잇기 → 파일 태그 읽기 → 미리보기 → 확인 → 백업 → 쓰기·확인 → 되돌리기.
 */
import { useEffect, useMemo, useState } from 'react';
import { textKeys } from '../lib/audio/tag-write';
import { applyTagChanges, BACKUP_DIR, saveJournal, undoJournal, updateJournal, type Journal } from '../lib/fs/apply';
import { ensurePermission, pickFolder, recallFolder, rememberFolder, scanFolder, type DirHandleLike, type FolderEntry, type ScanProgress } from '../lib/fs/folder';
import { fileChanges, planLibraryWrite, trackFiles } from '../lib/fs/library-write';
import { reviewPlan, summarizePlan } from '../lib/fs/plan';
import { guessPrefix } from '../lib/fs/reconcile';
import { readFileTags, type FileTags } from '../lib/fs/rename';
import type { Track } from '../lib/library/types';
import { FIELD_LABEL, type Change, type TidyOptions } from '../lib/tidy';

const SHOW = 300;
const STATUS = { ready: '바뀜', unchanged: '그대로', blocked: '막힘' } as const;
const stampOf = (e: FolderEntry) => `${e.size}:${e.lastModified}`;
/** 경로 → 읽은 태그(크기·수정 시각이 같으면 다시 읽지 않는다) */
const tagCache = new Map<string, { stamp: string; tags: FileTags }>();
const cached = (e: FolderEntry) => { const c = tagCache.get(e.path); return c?.stamp === stampOf(e) ? c.tags : undefined; };
const label = (t: Track) => (t.artist ? `${t.artist} - ${t.title}` : t.title);

export function LibraryWritePanel({ tracks, chosen, options, onClose }: {
  tracks: Track[];
  chosen: Change[];
  options: TidyOptions;
  onClose: () => void;
}) {
  const [dir, setDir] = useState<DirHandleLike>();
  const [access, setAccess] = useState<'none' | 'remembered' | 'granted'>('none');
  const [entries, setEntries] = useState<FolderEntry[]>();
  const [scanning, setScanning] = useState<ScanProgress>();
  const [prefixInput, setPrefixInput] = useState<string>();
  const [reading, setReading] = useState<{ done: number; total: number }>();
  const [version, setVersion] = useState(0);
  const [skipDiffer, setSkipDiffer] = useState(true);
  const [backup, setBackup] = useState(true);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState<string>();
  const [report, setReport] = useState<{ ok: string; problems: string[]; journal?: Journal }>();
  const [error, setError] = useState('');

  const scan = async (d: DirHandleLike) => {
    setError(''); setScanning({ files: 0, folders: 0 });
    try { setEntries(await scanFolder(d, setScanning)); }
    catch (e) { setError(e instanceof Error ? e.message : '폴더를 읽지 못했습니다.'); }
    finally { setScanning(undefined); }
  };
  // 폴더 살펴보기 화면에서 연 폴더를 같이 쓴다
  useEffect(() => {
    recallFolder().then(async (d) => {
      if (!d) return;
      setDir(d);
      const ok = await ensurePermission(d, 'readwrite', false);
      setAccess(ok ? 'granted' : 'remembered');
      if (ok) await scan(d);
    }).catch(() => undefined);
  }, []);
  const useRemembered = async () => {
    if (!dir) return;
    if (!(await ensurePermission(dir, 'readwrite'))) { setError('쓰기 권한을 받지 못했습니다.'); return; }
    setAccess('granted'); await scan(dir);
  };
  const open = async () => {
    setError('');
    try {
      const d = await pickFolder();
      if (!d) return;
      if (!(await ensurePermission(d, 'readwrite'))) { setError('쓰기 권한을 받지 못했습니다.'); return; }
      setDir(d); setAccess('granted'); setPrefixInput(undefined); setReport(undefined);
      await rememberFolder(d); await scan(d);
    } catch (e) { setError(e instanceof Error ? e.message : '폴더를 열지 못했습니다.'); }
  };

  const guessed = useMemo(() => (entries ? guessPrefix(tracks, entries) : undefined), [tracks, entries]);
  const prefix = (prefixInput ?? guessed ?? '').trim();
  const files = useMemo(() => (entries && prefix ? trackFiles(tracks, entries, prefix) : new Map<string, FolderEntry>()), [tracks, entries, prefix]);
  const plan = useMemo(() => planLibraryWrite(tracks, chosen, options, files), [tracks, chosen, options, files]);

  // 쓸 파일의 지금 태그를 읽는다(바꾸기 전 값과 라이브러리와 다른 칸을 보여 주려고)
  useEffect(() => {
    const todo = plan.edits.map((e) => e.entry).filter((e) => !cached(e));
    if (!todo.length) return;
    let live = true;
    (async () => {
      for (let i = 0; i < todo.length; i++) {
        const e = todo[i];
        let tags: FileTags = {};
        try { tags = await readFileTags(await e.handle.getFile()); } catch { /* 못 읽으면 빈 태그 */ }
        tagCache.set(e.path, { stamp: stampOf(e), tags });
        if (!live) return;
        if (i % 25 === 0 || i === todo.length - 1) setReading({ done: i + 1, total: todo.length });
      }
      if (live) { setReading(undefined); setVersion((v) => v + 1); }
    })();
    return () => { live = false; };
  }, [plan]);

  const all = useMemo(() => fileChanges(plan.edits, cached, skipDiffer), [plan, skipDiffer, version]);
  const rows = useMemo(() => all.filter((c) => textKeys(c.after).length > 0), [all]);
  const allSkipped = all.length - rows.length;
  const differCount = all.reduce((n, c) => n + c.differs.length, 0);
  const reviewed = useMemo(
    () => reviewPlan(rows.map((c) => ({ kind: 'tags' as const, path: c.path, before: c.before, after: c.after })), (entries ?? []).map((e) => e.path)),
    [rows, entries],
  );
  const summary = summarizePlan(reviewed);
  const reviewOf = new Map(reviewed.map((r) => [r.change.path, r]));
  const ready = reviewed.filter((r) => r.status === 'ready');
  const keptMix = plan.edits.filter((e) => e.keptMix).length;

  const apply = async () => {
    if (!dir) return;
    setConfirming(false); setReport(undefined); setError('');
    if (!(await ensurePermission(dir, 'readwrite'))) { setError('쓰기 권한을 받지 못해 적용하지 않았습니다.'); return; }
    const entryOf = new Map((entries ?? []).map((e) => [e.path, e]));
    const work = ready.flatMap((r) => {
      const entry = entryOf.get(r.change.path);
      return entry && r.change.kind === 'tags' ? [{ entry, after: r.change.after }] : [];
    });
    setBusy(`쓰는 중… 0/${work.length}`);
    try {
      const res = await applyTagChanges(dir, work, { backup, onProgress: (d, t) => setBusy(`쓰는 중… ${d}/${t}`) });
      const saved = res.journal ? await saveJournal(res.journal) : false;
      setReport({
        ok: `${res.done.length}곡의 음악 파일 태그를 고쳤습니다.${res.journal ? ` 원본은 ${dir.name}/${BACKUP_DIR}/${res.journal.id} 폴더에 백업했어요.` : ' 백업 없이 썼습니다.'}`,
        problems: res.failed.map((f) => `${f.path}: ${f.reason}`),
        journal: saved ? res.journal : undefined,
      });
      await scan(dir);
    } catch (e) {
      setError(e instanceof Error ? e.message : '적용하지 못했습니다.');
    } finally { setBusy(undefined); }
  };
  const undo = async (j: Journal) => {
    if (!(await ensurePermission(j.root, 'readwrite'))) { setError('권한을 받지 못해 되돌리지 않았습니다.'); return; }
    setBusy('되돌리는 중…');
    try {
      const res = await undoJournal(j);
      await updateJournal(j, j.items.filter((it) => res.skipped.some((s) => s.path === it.path)));
      setReport({ ok: `${res.restored.length}곡을 쓰기 전으로 되돌렸습니다.`, problems: res.skipped.map((s) => `${s.path}: ${s.reason}`) });
      if (dir) await scan(dir);
    } catch (e) {
      setError(e instanceof Error ? e.message : '되돌리지 못했습니다.');
    } finally { setBusy(undefined); }
  };

  return <section className="au-card fw-preview td-write" aria-label="음악 파일에 쓰기">
    <div className="fw-actions">
      <h3>고른 변경을 음악 파일에 쓰기</h3>
      <button className="ghost sm" onClick={onClose}>닫기</button>
    </div>
    <p className="small muted">음악 파일의 태그(제목·아티스트·앨범·장르·레이블·리믹서·코멘트)를 직접 고칩니다. 업로드하지 않고, 브라우저가 고른 폴더 안의 파일에 씁니다. MP3·FLAC·WAV·AIFF만 됩니다.</p>

    <div className="fw-actions">
      {dir && access === 'remembered' && <button className="btn-acc" onClick={useRemembered}>"{dir.name}" 폴더 쓰기</button>}
      <button className={dir && access !== 'none' ? 'ghost' : 'btn-acc'} onClick={open} disabled={!!scanning || !!busy}>{dir ? '다른 폴더 고르기' : '음악 폴더 고르기'}</button>
      {dir && access === 'granted' && <span className="small muted">폴더: <b>{dir.name}</b>{entries ? ` · 음악 파일 ${entries.length.toLocaleString()}개` : ''}</span>}
    </div>
    {scanning && <p className="small" role="status">폴더 훑는 중… 파일 {scanning.files.toLocaleString()}개</p>}
    {error && <p className="small warn" role="alert">{error}</p>}

    {entries && !scanning && <>
      <label className="fw-prefix small">
        <span>라이브러리에서 이 폴더의 위치</span>
        <input value={prefixInput ?? guessed ?? ''} onChange={(e) => setPrefixInput(e.target.value)} placeholder="예: C:\Users\me\Music\" />
      </label>
      {!prefix
        ? <p className="small warn">라이브러리 곡 경로와 겹치는 파일이 없어요. 라이브러리에 등록한 음악 폴더(또는 그 상위 폴더)를 골랐는지 확인하거나, 위치를 직접 적어 주세요.</p>
        : <p className="small">
          고른 변경 {new Set(chosen.map((c) => c.trackId)).size.toLocaleString()}곡 중 파일을 찾은 곡 <b>{plan.edits.length.toLocaleString()}</b>
          {plan.unmatched.length > 0 && <> · 파일 못 찾음 <span className="warn">{plan.unmatched.length.toLocaleString()}</span></>}
          {plan.onlyMix > 0 && <> · 믹스 칸만 바뀌어 쓸 게 없음 {plan.onlyMix.toLocaleString()}</>}
        </p>}
      {plan.unmatched.length > 0 && <details className="small">
        <summary>파일을 못 찾은 곡 보기</summary>
        <p className="muted">이 폴더 밖에 있거나, 옮겨졌거나, 이름이 바뀐 파일이에요. 폴더 살펴보기의 "라이브러리 대조"에서 찾을 수 있어요.</p>
        <ul>{plan.unmatched.slice(0, 50).map((t) => <li key={t.id}>{label(t)} <span className="muted">{t.location}</span></li>)}</ul>
        {plan.unmatched.length > 50 && <p className="muted">외 {plan.unmatched.length - 50}곡</p>}
      </details>}
      {keptMix > 0 && <p className="small muted">파일에는 "믹스" 칸이 없어서, {keptMix}곡은 제목의 믹스 이름(예: "(Extended Mix)")을 떼지 않고 나머지 정리만 씁니다.</p>}
      {reading && <p className="small" role="status">파일 태그 읽는 중… {reading.done.toLocaleString()}/{reading.total.toLocaleString()}</p>}

      {plan.edits.length > 0 && !reading && <>
        <label className="small"><input type="checkbox" checked={skipDiffer} onChange={(e) => setSkipDiffer(e.target.checked)} /> 파일 값이 라이브러리와 다른 칸은 건너뛰기</label>
        {differCount > 0 && <p className="small warn">{differCount}칸은 파일에 적힌 값이 라이브러리와 달라요(다른 프로그램에서 고쳤거나, 라이브러리에만 고친 값). {skipDiffer ? '그 칸은 쓰지 않아요.' : '체크를 끈 상태라 그 칸도 화면의 "바꾼 후" 값으로 덮어써요.'}</p>}
        <p className="small">파일 {rows.length.toLocaleString()}곡 · 바뀜 <b>{summary.ready}</b> · 그대로 {summary.unchanged} · 막힘 <span className={summary.blocked ? 'warn' : ''}>{summary.blocked}</span>{allSkipped > 0 && ` · 모든 칸을 건너뛴 곡 ${allSkipped}`}</p>
        {all.length > 0 && <table className="fw-table fw-tidy">
          <thead><tr><th>파일 · 칸</th><th>파일의 지금 값 → 바꾼 후</th><th>상태</th></tr></thead>
          <tbody>{all.slice(0, SHOW).flatMap((c) => {
            const r = reviewOf.get(c.path);
            return [
              <tr key={c.path} className={`fw-file fw-${r?.status ?? 'unchanged'}`}>
                <td className="fw-path" colSpan={2}><b>{c.path}</b></td>
                <td className="small">{r ? STATUS[r.status] : '건너뜀'}{r?.problems.map((m) => <div key={m} className="warn">{m}</div>)}</td>
              </tr>,
              ...textKeys(c.after).map((f) => <tr key={`${c.path}:${f}`} className="fw-field">
                <td className="small">{FIELD_LABEL[f]}</td>
                <td><s className="muted">{c.before[f] || '—'}</s> → <b>{c.after.text![f] || '(지움)'}</b>
                  {c.differs.some((d) => d.field === f) && <div className="small warn">라이브러리 값: {c.differs.find((d) => d.field === f)!.library || '(비어 있음)'}</div>}</td>
                <td></td>
              </tr>),
              ...c.skipped.map((f) => {
                const d = c.differs.find((x) => x.field === f)!;
                return <tr key={`${c.path}:${f}:skip`} className="fw-field">
                  <td className="small muted">{FIELD_LABEL[f]}</td>
                  <td className="small muted">건너뜀 · 파일: "{d.file || '(비어 있음)'}" · 라이브러리: "{d.library || '(비어 있음)'}" → 바꿀 값 "{c.edit.text[f] || '(지움)'}"</td>
                  <td></td>
                </tr>;
              }),
            ];
          })}</tbody>
        </table>}
        {all.length > SHOW && <p className="small muted">{all.length.toLocaleString()}곡 중 처음 {SHOW}곡만 보여 줍니다. 적용은 전체에 됩니다.</p>}

        {!confirming ? <div className="fw-actions">
          <button className="btn-acc" onClick={() => setConfirming(true)} disabled={!ready.length || !!busy}>음악 파일에 쓰기 ({ready.length}곡)</button>
          <label className="small"><input type="checkbox" checked={backup} onChange={(e) => setBackup(e.target.checked)} /> 쓰기 전에 원본 백업(되돌리기 가능)</label>
        </div> : <div className="fw-confirm" role="alertdialog" aria-label="쓰기 확인">
          <p><b>{ready.length}곡</b>의 음악 파일 태그를 고칩니다. 위 표의 칸만 바꾸고, 오디오·키·BPM·커버와 다른 태그는 그대로 둡니다.</p>
          <p className="small">{backup
            ? <>원본은 먼저 <b>{dir?.name}/{BACKUP_DIR}</b> 폴더에 복사해 둡니다(곡 크기만큼 공간이 더 듭니다).</>
            : <span className="warn">백업 없이 씁니다. 되돌릴 수 없어요.</span>}</p>
          <p className="small muted">DJ 앱에 등록된 곡은 앱에서 태그를 다시 읽어야 바뀐 값이 보여요(Rekordbox "태그 정보 다시 불러오기", Traktor "Read Tags From File").</p>
          <div className="fw-actions">
            <button className="btn-acc" onClick={apply}>쓰기</button>
            <button className="ghost" onClick={() => setConfirming(false)}>취소</button>
          </div>
        </div>}
      </>}
    </>}

    {busy && <p className="small" role="status">{busy}</p>}
    {report && <div className="fw-report" role="status">
      <p className="small ok">{report.ok}</p>
      {report.problems.length > 0 && <ul className="small warn">{report.problems.map((p) => <li key={p}>{p}</li>)}</ul>}
      {report.journal && <div className="fw-actions">
        <button className="ghost sm" onClick={() => undo(report.journal!)} disabled={!!busy}>방금 쓴 것 되돌리기</button>
        <span className="small muted">나중에는 <a href="#/folder">폴더 살펴보기</a>의 "적용 기록"에서 되돌릴 수 있어요.</span>
      </div>}
    </div>}
  </section>;
}
