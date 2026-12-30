import { useEffect, useMemo, useRef, useState } from 'react';
import { audioSession } from '../lib/audio/session';
import { canWriteFolders } from '../lib/fs/folder';
import type { ParsedLibrary } from '../lib/library/types';
import { FolderWorkspace } from './FolderWorkspace';

const AUDIO = /\.(wav|wave|aif|aiff|aifc|flac|mp3|m4a|aac|ogg|opus|webm)$/i;
const pathOf = (file: File) => file.webkitRelativePath || file.name;

export function FolderView({ library }: { library?: ParsedLibrary }) {
  const input = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState('');
  const [scanned, setScanned] = useState(false);
  const [total, setTotal] = useState(0);

  useEffect(() => { input.current?.setAttribute('webkitdirectory', ''); }, []);
  const visible = useMemo(() => files.filter(f => pathOf(f).toLocaleLowerCase().includes(query.toLocaleLowerCase())), [files, query]);
  const choose = (list: FileList | null) => {
    if (!list) return;
    const all = Array.from(list);
    const audio = all.filter(f => AUDIO.test(f.name)).sort((a, b) => pathOf(a).localeCompare(pathOf(b)));
    setTotal(all.length); setFiles(audio); setSelected(new Set()); setQuery(''); setScanned(true);
  };
  const selectVisible = (checked: boolean) => setSelected(previous => {
    const next = new Set(previous);
    for (const file of visible) checked ? next.add(pathOf(file)) : next.delete(pathOf(file));
    return next;
  });
  const analyze = () => {
    const chosen = files.filter(f => selected.has(pathOf(f)));
    if (!chosen.length) return;
    audioSession.add(chosen);
    location.hash = '#/audio';
  };
  return <main className="kw au">
    <section className="kw-head">
      <span className="eyebrow">Local folders</span>
      <h1>음원 폴더 살펴보기</h1>
      <p className="muted">폴더를 선택하면 하위 폴더의 음원 목록을 보여줍니다. 파일은 브라우저 안에서만 읽고, 원본은 "폴더에 직접 고치기"에서 확인을 거친 뒤에만 바꿉니다.</p>
    </section>
    {canWriteFolders() && <FolderWorkspace library={library} />}
    <div className="au-card">
      {canWriteFolders() && <p className="small muted">쓰기 권한 없이 음원 목록만 보고, 고른 곡을 분석할 수 있어요. 파일은 고치지 않습니다.</p>}
      <div className="au-actions">
        <button className={canWriteFolders() ? 'ghost' : 'btn-acc'} onClick={() => input.current?.click()}>{canWriteFolders() ? '목록만 보기' : '폴더 선택'}</button>
      </div>
      <input ref={input} type="file" multiple hidden onChange={e => { choose(e.target.files); e.target.value = ''; }} />
      {scanned && <p role="status">전체 파일 {total.toLocaleString()}개 중 지원 음원 {files.length.toLocaleString()}개 · 선택 {selected.size.toLocaleString()}곡</p>}
      {scanned && !files.length && <p className="muted">지원하는 음원 파일을 찾지 못했습니다.</p>}
    </div>
    {files.length > 0 && <section className="au-card">
      <label>경로 검색 <input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="파일명 또는 폴더명" /></label>
      <div className="au-actions">
        <button className="ghost sm" onClick={() => selectVisible(true)}>검색 결과 전체 선택</button>
        <button className="ghost sm" onClick={() => selectVisible(false)}>검색 결과 선택 해제</button>
        <button className="btn-acc" onClick={analyze} disabled={!selected.size}>선택한 곡 분석하기 ({selected.size})</button>
      </div>
      <p className="small muted">검색 결과 {visible.length.toLocaleString()}곡{visible.length > 500 ? ' 중 처음 500곡 표시. 전체 선택은 모든 검색 결과에 적용됩니다.' : ''}</p>
      <div style={{ maxHeight: 480, overflow: 'auto' }}>
        {visible.slice(0, 500).map(file => <label key={pathOf(file)} style={{ display: 'block', padding: '4px 0', overflowWrap: 'anywhere' }}>
          <input type="checkbox" checked={selected.has(pathOf(file))} onChange={e => {
            const checked = e.target.checked;
            setSelected(previous => { const next = new Set(previous); checked ? next.add(pathOf(file)) : next.delete(pathOf(file)); return next; });
          }} /> {pathOf(file)} <span className="muted small"> · {(file.size / 1048576).toFixed(1)} MB</span>
        </label>)}
      </div>
    </section>}
  </main>;
}
