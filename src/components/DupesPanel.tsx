/**
 * 폴더 안 중복 파일 정리. 찾기 → 묶음마다 남길 파일 고르기 → 나머지를 휴지통 폴더로 옮기기(지우지 않음).
 */
import { useEffect, useMemo, useState } from 'react';
import { applyTrash, saveJournal } from '../lib/fs/apply';
import { buildGroups, findExactGroups, findSimilarGroups, type DupeGroup, type DupeProgress } from '../lib/fs/dupes';
import { ensurePermission, TRASH_DIR, type DirHandleLike, type FolderEntry } from '../lib/fs/folder';
import { matchLibraryTracks } from '../lib/fs/library-paths';
import { readNameInfo, type NameInfo } from '../lib/fs/rename';
import type { ParsedLibrary } from '../lib/library/types';

const mb = (n: number) => `${(n / 1048576).toFixed(1)} MB`;
const ext = (n: string) => (/\.([^.]+)$/.exec(n)?.[1] ?? '').toUpperCase();

export function DupesPanel({ resetKey, dir, entries, library, onApplied }: {
  resetKey: number;
  dir: DirHandleLike;
  entries: FolderEntry[];
  library?: ParsedLibrary;
  onApplied: () => Promise<void>;
}) {
  const [similar, setSimilar] = useState(true);
  const [progress, setProgress] = useState<DupeProgress>();
  const [groups, setGroups] = useState<DupeGroup[]>();
  /** 묶음 번호 → 남길 파일 경로 */
  const [keep, setKeep] = useState<Map<number, string>>(new Map());
  /** 휴지통으로 옮기기로 한 경로 */
  const [trash, setTrash] = useState<Set<string>>(new Set());
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState<string>();
  const [report, setReport] = useState<{ ok: string; problems: string[] }>();
  const [error, setError] = useState('');

  useEffect(() => { setReport(undefined); }, [resetKey]);
  // 폴더를 다시 훑으면 찾은 결과는 낡는다
  useEffect(() => { setGroups(undefined); setTrash(new Set()); setConfirming(false); }, [entries]);

  const inLibrary = useMemo(
    () => new Set(library ? matchLibraryTracks(library.tracks, dir.name, entries.map((e) => e.path)).keys() : []),
    [library, dir, entries],
  );

  const find = async () => {
    setError(''); setReport(undefined); setGroups(undefined);
    try {
      const exact = await findExactGroups(entries, setProgress);
      let sim: FolderEntry[][] = [];
      if (similar) {
        const infos = new Map<string, NameInfo>();
        let done = 0;
        for (const e of entries) {
          try { infos.set(e.path, await readNameInfo(await e.handle.getFile())); } catch { /* 이름만으로 */ }
          if (++done % 20 === 0 || done === entries.length) setProgress({ stage: 'tags', done, total: entries.length });
        }
        sim = findSimilarGroups(entries, infos, exact);
      }
      const g = buildGroups(exact, sim, inLibrary);
      setGroups(g);
      setKeep(new Map(g.map((x, i) => [i, x.keep])));
      // 똑같은 파일 묶음만 기본으로 옮기기 선택. "같은 곡" 묶음은 사람이 확인하고 고른다
      setTrash(new Set(g.flatMap((x) => (x.kind === 'exact' ? x.files.filter((f) => f.path !== x.keep).map((f) => f.path) : []))));
    } catch (e) {
      setError(e instanceof Error ? e.message : '중복을 찾지 못했습니다.');
    } finally { setProgress(undefined); }
  };

  const chooseKeep = (i: number, path: string) => {
    setKeep((m) => new Map(m).set(i, path));
    setTrash((s) => { const n = new Set(s); n.delete(path); return n; });
  };
  const toggle = (path: string, on: boolean) => setTrash((s) => { const n = new Set(s); on ? n.add(path) : n.delete(path); return n; });

  const chosen = useMemo(() => {
    if (!groups) return [];
    const kept = new Set(keep.values());
    const seen = new Set<string>();
    return groups.flatMap((g) => g.files).filter((f) => trash.has(f.path) && !kept.has(f.path) && !seen.has(f.path) && seen.add(f.path));
  }, [groups, keep, trash]);
  const freed = chosen.reduce((n, f) => n + f.size, 0);
  const chosenInLibrary = chosen.filter((f) => inLibrary.has(f.path));

  const apply = async () => {
    setConfirming(false); setReport(undefined);
    if (!(await ensurePermission(dir, 'readwrite'))) { setError('쓰기 권한을 받지 못해 옮기지 않았습니다.'); return; }
    setBusy(`옮기는 중… 0/${chosen.length}`);
    try {
      const res = await applyTrash(dir, chosen, { onProgress: (d, t) => setBusy(`옮기는 중… ${d}/${t}`) });
      if (res.journal) await saveJournal(res.journal);
      setReport({ ok: `${res.done.length}개 파일을 ${TRASH_DIR} 폴더로 옮겼습니다. 아래 "적용 기록"에서 되돌릴 수 있고, 확인이 끝나면 "정리용 폴더 비우기"에서 비울 수 있어요.`, problems: res.failed.map((f) => `${f.path}: ${f.reason}`) });
      await onApplied();
    } catch (e) {
      setError(e instanceof Error ? e.message : '옮기지 못했습니다.');
    } finally { setBusy(undefined); }
  };

  const exactCount = groups?.filter((g) => g.kind === 'exact').length ?? 0;

  return <div className="fw-preview">
    <h3>중복 파일 정리</h3>
    <p className="small muted">폴더 전체({entries.length.toLocaleString()}곡)에서 찾습니다. 지우지 않고 <b>{TRASH_DIR}</b> 폴더로 옮겨요.</p>
    <div className="fw-actions">
      <button className="btn-acc" onClick={find} disabled={!!progress || !!busy}>{groups ? '다시 찾기' : '중복 찾기'}</button>
      <label className="small"><input type="checkbox" checked={similar} onChange={(e) => setSimilar(e.target.checked)} /> 태그·이름이 같은 곡도 찾기(형식·음질이 다른 파일)</label>
    </div>
    {progress && <p className="small" role="status">{progress.stage === 'compare' ? '내용 비교 중' : '태그 읽는 중'}… {progress.done.toLocaleString()}/{progress.total.toLocaleString()}</p>}
    {error && <p className="small warn" role="alert">{error}</p>}

    {groups && (groups.length === 0
      ? <p className="small ok">중복을 찾지 못했어요.</p>
      : <>
        <p className="small">똑같은 파일 {exactCount}묶음 · 같은 곡으로 보이는 파일 {groups.length - exactCount}묶음 · 옮길 파일 <b>{chosen.length}</b>개({mb(freed)})</p>
        <div className="fw-dupes">
          {groups.map((g, i) => <div key={i} className={`fw-group fw-${g.kind}`}>
            <div className="small"><b>{g.kind === 'exact' ? '똑같은 파일' : '같은 곡으로 보임'}</b>
              <span className="muted"> · 추천: {g.why}{g.kind === 'similar' ? ' · 형식·음질·버전이 다를 수 있으니 직접 확인하세요' : ''}</span></div>
            {g.files.map((f) => {
              const isKeep = keep.get(i) === f.path;
              return <div key={f.path} className="fw-dupe-row">
                <label className="small" title="남길 파일"><input type="radio" name={`keep-${i}`} checked={isKeep} onChange={() => chooseKeep(i, f.path)} /> 남기기</label>
                <label className="small" title="휴지통 폴더로 옮기기"><input type="checkbox" checked={!isKeep && trash.has(f.path)} disabled={isKeep} onChange={(e) => toggle(f.path, e.target.checked)} /> 옮기기</label>
                <span className="fw-path">{f.path}</span>
                <span className="muted small">{ext(f.name)} · {mb(f.size)} · {new Date(f.lastModified).toLocaleDateString()}</span>
                {inLibrary.has(f.path) && <span className="small warn">라이브러리</span>}
              </div>;
            })}
          </div>)}
        </div>
        {chosenInLibrary.length > 0 && <p className="small warn">옮길 파일 중 {chosenInLibrary.length}개는 불러온 DJ 라이브러리에 등록돼 있어요. 옮기면 DJ 앱에서 "파일 없음"이 되고, 그 곡의 큐·플레이리스트를 잃을 수 있어요. Gig check의 중복 합치기로 큐를 먼저 옮기는 걸 권해요.</p>}
        {!library && <p className="small muted">DJ 앱 라이브러리를 불러오면, 등록된 파일을 남기도록 추천하고 옮길 때 경고해 드려요.</p>}

        {!confirming ? <div className="fw-actions">
          <button className="btn-acc" onClick={() => setConfirming(true)} disabled={!chosen.length || !!busy}>휴지통 폴더로 옮기기 ({chosen.length}개)</button>
        </div> : <div className="fw-confirm" role="alertdialog" aria-label="옮기기 확인">
          <p><b>{chosen.length}개</b> 파일({mb(freed)})을 <b>{dir.name}/{TRASH_DIR}</b> 폴더로 옮깁니다. 원래 폴더 구조를 그대로 두고, 지우지는 않아요.</p>
          <p className="small">되돌리기 기록을 남겨요. 브라우저에 따라 "복사 후 원래 파일 삭제"로 처리돼서 잠깐 그만큼 공간이 더 들 수 있어요. 공간은 휴지통 폴더를 직접 비워야 늘어납니다.</p>
          {chosenInLibrary.length > 0 && <p className="small warn">DJ 라이브러리에 있는 {chosenInLibrary.length}개가 포함돼 있어요.</p>}
          <div className="fw-actions">
            <button className="btn-acc" onClick={apply}>옮기기</button>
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
