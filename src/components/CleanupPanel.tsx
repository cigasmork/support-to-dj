/**
 * 휴지통 폴더·백업 폴더 비우기(영구 삭제). 크기와 들어 있는 파일을 보여 주고, 확인을 받은 뒤에만 지운다.
 */
import { useEffect, useState } from 'react';
import { updateJournal, type Journal } from '../lib/fs/apply';
import { DIR_OF, emptyFolder, journalsAfterEmpty, measure, type CleanupTarget, type FolderSize } from '../lib/fs/cleanup';
import { ensurePermission, type DirHandleLike } from '../lib/fs/folder';

const mb = (n: number) => (n >= 1073741824 ? `${(n / 1073741824).toFixed(2)} GB` : n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const LABEL: Record<CleanupTarget, { name: string; what: string; lose: string }> = {
  trash: { name: '휴지통', what: '"중복 정리"에서 옮긴 파일', lose: '휴지통으로 옮기기' },
  backup: { name: '백업', what: '태그를 쓰기 전에 복사해 둔 원본', lose: '태그 쓰기' },
};

export function CleanupPanel({ dir, journals, refreshKey, onDone }: {
  dir: DirHandleLike;
  /** 이 폴더의 되돌리기 기록 */
  journals: Journal[];
  /** 바뀌면 크기를 다시 잰다. 폴더 목록을 넘긴다(적용·되돌리기 뒤에는 늘 다시 훑으므로 새 배열이 된다) */
  refreshKey: unknown;
  onDone: () => Promise<void>;
}) {
  const [sizes, setSizes] = useState<Partial<Record<CleanupTarget, FolderSize>>>({});
  const [asking, setAsking] = useState<CleanupTarget>();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok?: string; error?: string }>();

  useEffect(() => {
    let live = true;
    Promise.all([measure(dir, 'trash'), measure(dir, 'backup')])
      .then(([trash, backup]) => { if (live) setSizes({ trash, backup }); })
      .catch(() => undefined);
    return () => { live = false; };
  }, [dir, refreshKey]);

  const run = async (target: CleanupTarget) => {
    setAsking(undefined); setMsg(undefined);
    if (!(await ensurePermission(dir, 'readwrite'))) { setMsg({ error: '쓰기 권한을 받지 못해 지우지 않았습니다.' }); return; }
    setBusy(true);
    const size = sizes[target];
    try {
      await emptyFolder(dir, target);
      for (const { journal, remaining } of journalsAfterEmpty(journals, target)) await updateJournal(journal, remaining);
      setMsg({ ok: `${LABEL[target].name} 폴더(${DIR_OF[target]})를 비웠습니다${size ? `: 파일 ${size.files.toLocaleString()}개, ${mb(size.bytes)}` : ''}.` });
      setSizes((s) => ({ ...s, [target]: undefined }));
      await onDone();
    } catch (e) {
      setMsg({ error: e instanceof Error ? e.message : '지우지 못했습니다.' });
    } finally { setBusy(false); }
  };

  const targets = (['trash', 'backup'] as CleanupTarget[]).filter((t) => sizes[t]);
  if (!targets.length && !msg) return null;

  return <div className="fw-journal fw-cleanup">
    <h3>정리용 폴더 비우기</h3>
    {targets.map((t) => {
      const s = sizes[t]!;
      const lost = journalsAfterEmpty(journals, t).length;
      return <div key={t} className="fw-cleanup-row">
        <div className="fw-actions">
          <span className="small"><b>{LABEL[t].name}</b> <span className="muted">{DIR_OF[t]}</span> · {LABEL[t].what} · 파일 {s.files.toLocaleString()}개 · <b>{mb(s.bytes)}</b></span>
          <button className="ghost sm" onClick={() => { setMsg(undefined); setAsking(t); }} disabled={busy || asking === t}>{LABEL[t].name} 비우기</button>
        </div>
        <details className="small"><summary>들어 있는 파일 보기{s.files > s.sample.length ? ` (처음 ${s.sample.length}개)` : ''}</summary>
          <ul>{s.sample.map((p) => <li key={p} className="fw-path">{p}</li>)}</ul>
        </details>
        {asking === t && <div className="fw-confirm" role="alertdialog" aria-label={`${LABEL[t].name} 비우기 확인`}>
          <p><b>{DIR_OF[t]}</b> 폴더의 파일 <b>{s.files.toLocaleString()}개({mb(s.bytes)})</b>를 영구히 지웁니다.</p>
          <p className="small warn">되돌릴 수 없어요. 브라우저가 지운 파일은 컴퓨터 휴지통으로도 가지 않습니다.</p>
          {lost > 0 && <p className="small">위 "적용 기록" 중 {LABEL[t].lose} 기록 {lost}개도 더는 되돌릴 수 없게 되어 함께 지웁니다.</p>}
          {t === 'backup' && <p className="small muted">DJ 앱에서 바뀐 태그를 확인한 뒤에 비우는 걸 권해요.</p>}
          <div className="fw-actions">
            <button className="btn-acc" onClick={() => run(t)} disabled={busy}>영구히 지우기</button>
            <button className="ghost" onClick={() => setAsking(undefined)}>취소</button>
          </div>
        </div>}
      </div>;
    })}
    {busy && <p className="small" role="status">지우는 중…</p>}
    {msg?.ok && <p className="small ok" role="status">{msg.ok}</p>}
    {msg?.error && <p className="small warn" role="alert">{msg.error}</p>}
  </div>;
}
