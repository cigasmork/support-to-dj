/**
 * 태그 정리 결과를 원본 파일에 쓴다. 파일 태그 읽기 → 정리 규칙 → 미리보기(칸마다 끄기) → 확인 → 백업 → 쓰기·확인.
 */
import { useEffect, useMemo, useState } from 'react';
import { applyTagChanges, BACKUP_DIR, saveJournal } from '../lib/fs/apply';
import { ensurePermission, type DirHandleLike, type FolderEntry } from '../lib/fs/folder';
import { reviewPlan, summarizePlan } from '../lib/fs/plan';
import { readFileTags, type FileTags } from '../lib/fs/rename';
import { FILE_SKIP_RULES, fileTrack, tidyFiles, toTagEdits } from '../lib/fs/tidy-files';
import { changeKey, FIELD_LABEL, genreRows, RULE_ORDER, RULES, type TidyRule } from '../lib/tidy';

const SHOW = 300;
const STATUS = { ready: '바뀜', unchanged: '그대로', blocked: '막힘' } as const;
const stampOf = (e: FolderEntry) => `${e.size}:${e.lastModified}`;
/** 경로 → 읽은 태그. 탭을 오가도 다시 읽지 않게 남겨 둔다 */
const tagCache = new Map<string, { stamp: string; tags: FileTags }>();
const RULES_FOR_FILES = RULE_ORDER.filter((r) => !FILE_SKIP_RULES.has(r));

export function TidyFilesPanel({ resetKey, dir, entries, targets, onApplied }: {
  resetKey: number;
  dir: DirHandleLike;
  entries: FolderEntry[];
  /** 목록에서 고른 곡. 비어 있으면 폴더 전체 */
  targets: FolderEntry[];
  onApplied: () => Promise<void>;
}) {
  const scope = targets.length ? targets : entries;
  const [rules, setRules] = useState<Set<TidyRule>>(() => new Set(RULES_FOR_FILES.filter((r) => RULES[r].on && r !== 'caps')));
  const [loaded, setLoaded] = useState<FolderEntry[]>();
  const [reading, setReading] = useState<{ done: number; total: number }>();
  const [off, setOff] = useState<Set<string>>(new Set());
  const [backup, setBackup] = useState(true);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState<string>();
  const [report, setReport] = useState<{ ok: string; problems: string[] }>();
  const [error, setError] = useState('');

  useEffect(() => { setReport(undefined); }, [resetKey]);
  // 다시 훑으면 읽은 목록은 낡는다(캐시는 크기·수정 시각이 같으면 다시 쓴다)
  useEffect(() => { setLoaded(undefined); setConfirming(false); }, [entries, targets]);

  const read = async () => {
    setError(''); setReport(undefined); setOff(new Set());
    const list = scope;
    let n = 0;
    for (const e of list) {
      if (tagCache.get(e.path)?.stamp !== stampOf(e)) {
        try { tagCache.set(e.path, { stamp: stampOf(e), tags: await readFileTags(await e.handle.getFile()) }); }
        catch { tagCache.set(e.path, { stamp: stampOf(e), tags: {} }); }
      }
      if (++n % 25 === 0 || n === list.length) setReading({ done: n, total: list.length });
    }
    setReading(undefined);
    setLoaded(list);
  };

  const files = useMemo(() => (loaded ?? []).map((e) => ({ path: e.path, name: e.name, tags: tagCache.get(e.path)?.tags ?? {} })), [loaded]);
  const genreMap = useMemo(() => new Map(genreRows(files.map((f) => fileTrack(f.path, f.name, f.tags))).map((r) => [r.raw, r.suggested])), [files]);
  const changes = useMemo(() => tidyFiles(files, { rules, genreMap }), [files, rules, genreMap]);
  const chosen = changes.filter((c) => !off.has(changeKey(c)));
  const edits = useMemo(() => toTagEdits(chosen, (p) => tagCache.get(p)?.tags), [chosen]);
  const reviewed = useMemo(() => reviewPlan(edits.map((e) => ({ kind: 'tags' as const, ...e })), entries.map((e) => e.path)), [edits, entries]);
  const summary = summarizePlan(reviewed);
  const statusOf = new Map(reviewed.map((r) => [r.change.path, r]));
  const ready = reviewed.filter((r) => r.status === 'ready');

  const byFile = useMemo(() => {
    const m = new Map<string, typeof changes>();
    for (const c of changes) (m.get(c.trackId) ?? m.set(c.trackId, []).get(c.trackId)!).push(c);
    return [...m];
  }, [changes]);

  const apply = async () => {
    setConfirming(false); setReport(undefined); setError('');
    if (!(await ensurePermission(dir, 'readwrite'))) { setError('쓰기 권한을 받지 못해 적용하지 않았습니다.'); return; }
    const entryOf = new Map(entries.map((e) => [e.path, e]));
    const work = ready.flatMap((r) => {
      const entry = entryOf.get(r.change.path);
      return entry && r.change.kind === 'tags' ? [{ entry, after: r.change.after }] : [];
    });
    setBusy(`쓰는 중… 0/${work.length}`);
    try {
      const res = await applyTagChanges(dir, work, { backup, onProgress: (d, t) => setBusy(`쓰는 중… ${d}/${t}`) });
      if (res.journal) await saveJournal(res.journal);
      setReport({
        ok: `${res.done.length}곡의 태그를 정리했습니다.${res.journal ? ` 원본은 ${BACKUP_DIR}/${res.journal.id} 폴더에 백업했고, 아래 "적용 기록"에서 되돌릴 수 있어요.` : ' 백업 없이 썼습니다.'}`,
        problems: res.failed.map((f) => `${f.path}: ${f.reason}`),
      });
      await onApplied();
    } catch (e) {
      setError(e instanceof Error ? e.message : '적용하지 못했습니다.');
    } finally { setBusy(undefined); }
  };

  const toggleRule = (r: TidyRule, on: boolean) => setRules((s) => { const n = new Set(s); on ? n.add(r) : n.delete(r); return n; });
  const toggle = (keys: string[], on: boolean) => setOff((s) => { const n = new Set(s); for (const k of keys) on ? n.delete(k) : n.add(k); return n; });

  return <div className="fw-preview">
    <h3>태그 정리 결과를 파일에 쓰기</h3>
    <p className="small muted">{targets.length ? `목록에서 고른 ${targets.length.toLocaleString()}곡` : `폴더 전체 ${entries.length.toLocaleString()}곡`}의 제목·아티스트·앨범·장르·레이블·리믹서·코멘트 태그를 "태그 정리"와 같은 규칙으로 고칩니다. 키·BPM·커버·다른 태그와 오디오는 그대로 둡니다.</p>
    <div className="fw-rules small">
      {RULES_FOR_FILES.map((r) => <label key={r} title={RULES[r].desc}><input type="checkbox" checked={rules.has(r)} onChange={(e) => toggleRule(r, e.target.checked)} /> {RULES[r].label}</label>)}
    </div>
    <p className="small muted">파일에는 "믹스" 칸이 없어서 제목에서 믹스를 떼는 규칙은 쓰지 않아요. 장르 통일은 이 폴더에서 가장 많이 쓴 표기로 맞춥니다.</p>
    <div className="fw-actions">
      <button className="btn-acc" onClick={read} disabled={!!reading || !!busy}>{loaded ? '태그 다시 읽기' : '태그 읽고 정리안 만들기'}</button>
    </div>
    {reading && <p className="small" role="status">태그 읽는 중… {reading.done.toLocaleString()}/{reading.total.toLocaleString()}</p>}
    {error && <p className="small warn" role="alert">{error}</p>}

    {loaded && !reading && (byFile.length === 0
      ? <p className="small ok">고칠 태그가 없어요.</p>
      : <>
        <p className="small">고칠 곳 {changes.length.toLocaleString()}개 · 파일 {byFile.length.toLocaleString()}곡 · 바뀜 <b>{summary.ready}</b> · 그대로 {summary.unchanged} · 막힘 <span className={summary.blocked ? 'warn' : ''}>{summary.blocked}</span></p>
        <table className="fw-table fw-tidy">
          <thead><tr><th></th><th>파일 · 칸</th><th>바꾸기 전 → 바꾼 후</th><th>규칙</th></tr></thead>
          <tbody>{byFile.slice(0, SHOW).flatMap(([path, list]) => {
            const r = statusOf.get(path);
            const keys = list.map(changeKey);
            const allOn = keys.every((k) => !off.has(k));
            return [
              <tr key={path} className={`fw-file fw-${r?.status ?? 'unchanged'}`}>
                <td><input type="checkbox" checked={allOn} aria-label={`${path} 전체`} onChange={(e) => toggle(keys, e.target.checked)} /></td>
                <td className="fw-path" colSpan={2}><b>{path}</b></td>
                <td className="small">{r ? STATUS[r.status] : '쓰지 않음'}{r?.problems.map((m) => <div key={m} className="warn">{m}</div>)}</td>
              </tr>,
              ...list.map((c) => {
                const k = changeKey(c);
                return <tr key={k} className="fw-field">
                  <td><input type="checkbox" checked={!off.has(k)} aria-label={`${path} ${FIELD_LABEL[c.field]}`} onChange={(e) => toggle([k], e.target.checked)} /></td>
                  <td className="small">{FIELD_LABEL[c.field]}</td>
                  <td><s className="muted">{c.from || '—'}</s> → <b>{c.to || '(지움)'}</b></td>
                  <td className="small muted">{c.rules.map((x) => RULES[x].label).join(' + ')}</td>
                </tr>;
              }),
            ];
          })}</tbody>
        </table>
        {byFile.length > SHOW && <p className="small muted">{byFile.length.toLocaleString()}곡 중 처음 {SHOW}곡만 보여 줍니다. 적용은 체크된 전체에 됩니다.</p>}
        {!confirming ? <div className="fw-actions">
          <button className="btn-acc" onClick={() => setConfirming(true)} disabled={!ready.length || !!busy}>원본에 적용 ({ready.length}곡)</button>
          <label className="small"><input type="checkbox" checked={backup} onChange={(e) => setBackup(e.target.checked)} /> 쓰기 전에 원본 백업(되돌리기 가능)</label>
        </div> : <div className="fw-confirm" role="alertdialog" aria-label="적용 확인">
          <p><b>{ready.length}곡</b>의 원본 파일 태그를 고칩니다. 체크한 칸만 바꾸고, 오디오와 다른 태그는 그대로 둡니다.</p>
          <p className="small">{backup
            ? <>원본은 먼저 <b>{dir.name}/{BACKUP_DIR}</b> 폴더에 복사해 둡니다(곡 크기만큼 공간이 더 듭니다).</>
            : <span className="warn">백업 없이 씁니다. 되돌릴 수 없어요.</span>}</p>
          <p className="small muted">DJ 앱에 이미 등록된 곡은 앱에서 태그를 다시 읽어야 바뀐 값이 보입니다(Rekordbox "태그 정보 다시 불러오기", Traktor "Read Tags From File"). 라이브러리 쪽만 고치려면 "태그 정리" 화면의 XML 내보내기를 쓰세요.</p>
          <div className="fw-actions">
            <button className="btn-acc" onClick={apply}>적용하기</button>
            <button className="ghost" onClick={() => setConfirming(false)}>취소</button>
          </div>
        </div>}
      </>)}
    {busy && <p className="small" role="status">{busy}</p>}
    {report && <div className="fw-report" role="status">
      <p className="small ok">{report.ok}</p>
      {report.problems.length > 0 && <ul className="small warn">{report.problems.map((p) => <li key={p}>{p}</li>)}</ul>}
    </div>}
  </div>;
}
