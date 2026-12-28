/**
 * 불러온 DJ 라이브러리와 연 폴더 대조: 끊긴 경로(파일 없는 곡)와 고아 파일(라이브러리에 없는 파일).
 * 파일은 건드리지 않는다. 다시 이은 곡·고아 파일을 XML/NML/m3u8로 내보낸다.
 */
import { useEffect, useMemo, useState } from 'react';
import type { FolderEntry } from '../lib/fs/folder';
import { autoPicks, guessPrefix, locationFor, orphanTrack, reconcile, suggestRelinks, type Candidate, type Strength } from '../lib/fs/reconcile';
import { readNameInfo, type NameInfo } from '../lib/fs/rename';
import { PLATFORM_LABEL, type ParsedLibrary, type Track } from '../lib/library/types';
import { ExportButtons } from './ExportButtons';

const STRENGTH: Record<Strength, string> = { strong: '확실', medium: '가능성 있음', weak: '약함' };
const SHOW = 300;
const infoCache = new Map<string, { stamp: string; info: NameInfo }>();
const stampOf = (e: FolderEntry) => `${e.size}:${e.lastModified}`;
const label = (t: Track) => (t.artist ? `${t.artist} - ${t.title}` : t.title);

export function ReconcilePanel({ dirName, entries, library }: { dirName: string; entries: FolderEntry[]; library?: ParsedLibrary }) {
  const guessed = useMemo(() => (library ? guessPrefix(library.tracks, entries) : undefined), [library, entries]);
  const [prefixInput, setPrefixInput] = useState<string>();
  const prefix = (prefixInput ?? guessed ?? '').trim();
  const result = useMemo(() => (library && prefix ? reconcile(library.tracks, entries, prefix) : undefined), [library, entries, prefix]);

  // 고아 파일의 태그(아티스트·제목)를 읽어 후보 찾기와 내보내기에 쓴다. 위치를 고쳐 쓰는 동안 다시 읽지 않도록 파일별로 남겨 둔다
  const [version, setVersion] = useState(0);
  const [reading, setReading] = useState<{ done: number; total: number }>();
  useEffect(() => {
    const todo = (result?.orphans ?? []).filter((e) => infoCache.get(e.path)?.stamp !== stampOf(e));
    if (!todo.length) return;
    let live = true;
    (async () => {
      for (let i = 0; i < todo.length; i++) {
        const e = todo[i];
        let info: NameInfo = { name: e.name.replace(/\.[^.]+$/, '') };
        try { info = await readNameInfo(await e.handle.getFile()); } catch { /* 이름만 */ }
        infoCache.set(e.path, { stamp: stampOf(e), info });
        if (!live) return;
        if (i % 25 === 0 || i === todo.length - 1) setReading({ done: i + 1, total: todo.length });
      }
      if (live) { setReading(undefined); setVersion((v) => v + 1); }
    })();
    return () => { live = false; };
  }, [result]);
  const infos = useMemo(() => {
    const m = new Map<string, NameInfo>();
    for (const e of result?.orphans ?? []) { const c = infoCache.get(e.path); if (c?.stamp === stampOf(e)) m.set(e.path, c.info); }
    return m;
  }, [result, version]);

  const suggestions = useMemo(() => (result ? suggestRelinks(result.missing, result.orphans, infos) : new Map<string, Candidate[]>()), [result, infos]);
  const [picks, setPicks] = useState<Map<string, string>>(new Map());
  useEffect(() => { setPicks(autoPicks(suggestions)); }, [suggestions]);

  if (!library) {
    return <div className="fw-preview">
      <h3>라이브러리 대조</h3>
      <p className="small muted">DJ 앱 라이브러리를 먼저 불러와 주세요. <a href="#/library">라이브러리</a> 화면에서 Rekordbox XML, Traktor NML 등을 넣으면, 이 폴더와 맞춰서 파일이 없는 곡과 라이브러리에 없는 파일을 찾아 드려요.</p>
    </div>;
  }

  const relinked = result ? result.missing.filter((t) => picks.has(t.id)).map((t) => ({ ...t, location: locationFor(prefix, picks.get(t.id)!) })) : [];
  const used = new Set(picks.values());
  const orphansLeft = result ? result.orphans.filter((e) => !used.has(e.path)) : [];
  const noCandidate = result ? result.missing.filter((t) => !suggestions.has(t.id)) : [];

  return <div className="fw-preview">
    <h3>라이브러리 대조 <span className="muted small">{PLATFORM_LABEL[library.platform]} · {library.tracks.length.toLocaleString()}곡</span></h3>
    <p className="small muted">파일은 건드리지 않아요. 결과를 DJ 앱에 넣을 파일로 내보냅니다.</p>
    <label className="small fw-prefix"><span>이 폴더(<b>{dirName}</b>)의 실제 위치</span>
      <input value={prefixInput ?? guessed ?? ''} onChange={(e) => setPrefixInput(e.target.value)} placeholder="예: C:\Users\이름\Music\ 또는 /Users/이름/Music/" spellCheck={false} />
    </label>
    <p className="small muted">{guessed
      ? (prefixInput === undefined || prefixInput === guessed ? '라이브러리 경로와 겹치는 부분으로 자동으로 찾았어요. 다르면 고쳐 주세요.' : '직접 입력한 위치로 대조합니다.')
      : '라이브러리 경로 중에 이 폴더의 파일과 겹치는 곳을 찾지 못했어요. 이 폴더가 DJ 앱에서 보이는 위치를 직접 입력해 주세요(드라이브 이름이나 /Volumes/… 포함).'}</p>

    {result && <>
      <p className="small">이 위치 아래 라이브러리 곡 <b>{result.under.toLocaleString()}</b> · 제자리 {result.ok.toLocaleString()} · 파일 없음 <span className={result.missing.length ? 'warn' : ''}><b>{result.missing.length.toLocaleString()}</b></span> · 라이브러리에 없는 파일 <b>{result.orphans.length.toLocaleString()}</b>
        {reading && ` · 태그 읽는 중 ${reading.done}/${reading.total}`}</p>
      {result.under === 0 && <p className="small warn">이 위치 아래에 있는 라이브러리 곡이 없어요. 위치가 맞는지 확인해 주세요.</p>}

      {result.missing.length > 0 && <section className="fw-recon">
        <h4>파일이 없는 곡 {result.missing.length.toLocaleString()}곡</h4>
        <p className="small muted">폴더 안 "라이브러리에 없는 파일" 중에서 같은 이름·같은 태그·같은 크기인 파일을 후보로 골랐어요. "확실"한 후보가 하나뿐일 때만 미리 골라 둡니다.</p>
        <table className="fw-table">
          <thead><tr><th>곡</th><th>라이브러리 경로</th><th>다시 이을 파일</th></tr></thead>
          <tbody>{result.missing.slice(0, SHOW).map((t) => {
            const list = suggestions.get(t.id) ?? [];
            const pick = picks.get(t.id) ?? '';
            return <tr key={t.id}>
              <td>{label(t)}</td>
              <td className="fw-path muted small">{t.location}</td>
              <td>{list.length ? <>
                <select value={pick} onChange={(e) => setPicks((m) => { const n = new Map(m); e.target.value ? n.set(t.id, e.target.value) : n.delete(t.id); return n; })} aria-label={`${label(t)} 다시 이을 파일`}>
                  <option value="">잇지 않음</option>
                  {list.map((c) => <option key={c.path} value={c.path}>{c.path} — {STRENGTH[c.strength]}</option>)}
                </select>
                {pick && <div className="small muted">{list.find((c) => c.path === pick)?.why}</div>}
              </> : <span className="small muted">후보 없음</span>}</td>
            </tr>;
          })}</tbody>
        </table>
        {result.missing.length > SHOW && <p className="small muted">{result.missing.length.toLocaleString()}곡 중 처음 {SHOW}곡만 보여 줍니다. 내보내기는 전체에 적용돼요.</p>}
        {relinked.length > 0 ? <div className="fw-confirm">
          <p className="small"><b>{relinked.length}곡</b>의 경로를 고른 파일로 바꾼 라이브러리 파일이에요. 큐·그리드·태그는 라이브러리에서 읽은 그대로 들어갑니다.</p>
          <ExportButtons platform={library.platform} formats={['rekordbox', 'traktor']} label="새 경로로"
            job={() => ({ baseName: '경로 다시 잇기', playlists: [{ name: '경로 다시 잇기', trackIds: relinked.map((t) => t.id) }], tracks: new Map(relinked.map((t) => [t.id, t])), sourcePlatform: library.platform, folder: 'Crate reader' })} />
          <p className="small muted">같은 이름으로 옮기기만 한 파일은 DJ 앱의 자체 기능(Rekordbox "재배치", Traktor "Relocate")으로도 찾을 수 있어요. 이름까지 바뀐 파일은 이 내보내기를 쓰세요. 실제 앱에서 큐가 함께 옮겨지는지는 아직 직접 확인하지 못했어요.</p>
        </div> : <p className="small muted">다시 이을 파일을 고르면 새 경로로 내보낼 수 있어요.</p>}
        {noCandidate.length > 0 && <details className="small">
          <summary>후보가 없는 곡 {noCandidate.length.toLocaleString()}곡</summary>
          <ul>{noCandidate.slice(0, SHOW).map((t) => <li key={t.id}>{label(t)} <span className="muted">· {t.location}</span></li>)}</ul>
          <p className="muted">다른 폴더나 드라이브에 있거나 지워진 파일일 수 있어요. Gig check에서도 확인할 수 있어요.</p>
        </details>}
      </section>}

      {orphansLeft.length > 0 && <section className="fw-recon">
        <h4>라이브러리에 없는 파일 {orphansLeft.length.toLocaleString()}개{used.size > 0 && <span className="muted small"> (다시 이을 파일로 고른 {used.size}개 제외)</span>}</h4>
        <ul className="fw-orphans small">{orphansLeft.slice(0, SHOW).map((e) => <li key={e.path}><span className="fw-path">{e.path}</span>{infos.get(e.path)?.title && <span className="muted"> · {infos.get(e.path)!.artist} - {infos.get(e.path)!.title}</span>}</li>)}</ul>
        {orphansLeft.length > SHOW && <p className="small muted">{orphansLeft.length.toLocaleString()}개 중 처음 {SHOW}개만 보여 줍니다.</p>}
        <ExportButtons platform={library.platform} formats={['m3u8', 'rekordbox', 'traktor']} label="플레이리스트로"
          job={() => {
            const ts = orphansLeft.map((e) => orphanTrack(e, prefix, infos.get(e.path)));
            return { baseName: '라이브러리에 없는 파일', playlists: [{ name: '라이브러리에 없는 파일', trackIds: ts.map((t) => t.id) }], tracks: new Map(ts.map((t) => [t.id, t])), sourcePlatform: library.platform, folder: 'Crate reader' };
          }} />
        <p className="small muted">DJ 앱에 가져오면 이 파일들이 플레이리스트 하나로 들어가요. 중복 파일일 수도 있으니 "중복 정리"도 함께 확인해 보세요.</p>
      </section>}

      {result.under > 0 && !result.missing.length && !result.orphans.length && <p className="small ok">라이브러리와 폴더가 정확히 맞아요.</p>}
    </>}
  </div>;
}
