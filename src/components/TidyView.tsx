import { useMemo, useState } from 'react';
import { downloadText } from '../lib/export';
import type { ExportJob } from '../lib/export/formats';
import { ExportButtons } from './ExportButtons';
import type { ParsedLibrary, Track } from '../lib/library/types';
import {
  changeKey,
  changesToCsv,
  familyLabel,
  familyMap,
  FIELD_LABEL,
  genreRows,
  RULE_ORDER,
  RULES,
  tidyLibrary,
  tidyExport,
  type Change,
  type TidyRule,
} from '../lib/tidy';
import { EmptyLibrary, TrackLine } from './common';
import { canWriteFolders } from '../lib/fs/folder';
import { LibraryWritePanel } from './LibraryWritePanel';

const PAGE = 40;

export function TidyView({ library, onLoadSample }: { library: ParsedLibrary | undefined; onLoadSample: () => void }) {
  const [rules, setRules] = useState<Set<TidyRule>>(() => new Set(RULE_ORDER.filter((r) => RULES[r].on && r !== 'caps')));
  const rows = useMemo(() => (library ? genreRows(library.tracks) : []), [library]);
  // 장르 표: 표기 → 바꿀 이름. 처음엔 같은 묶음의 대표 표기
  const [genreTo, setGenreTo] = useState<Map<string, string> | undefined>();
  const genreMap = useMemo(() => genreTo ?? new Map(rows.map((r) => [r.raw, r.suggested])), [genreTo, rows]);
  const [off, setOff] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState<TidyRule | 'all'>('all');
  const [limit, setLimit] = useState(PAGE);
  const [note, setNote] = useState<string>();
  const [query, setQuery] = useState('');

  const options = useMemo(() => ({ rules, genreMap }), [rules, genreMap]);
  const changes = useMemo(() => (library ? tidyLibrary(library.tracks, options) : []), [library, options]);
  const [writing, setWriting] = useState(false);
  const byId = useMemo(() => new Map(library?.tracks.map((t) => [t.id, t]) ?? []), [library]);

  // 규칙별 개수(지금 켜진 규칙 기준, 한 칸에 여러 규칙이면 각각 센다)
  const perRule = useMemo(() => {
    const m = new Map<TidyRule, number>();
    for (const c of changes) for (const r of c.rules) m.set(r, (m.get(r) ?? 0) + 1);
    return m;
  }, [changes]);
  // 꺼진 규칙은 켰을 때 몇 칸이 바뀌는지 미리 보여 준다
  const potential = useMemo(() => {
    if (!library) return new Map<TidyRule, number>();
    const m = new Map<TidyRule, number>();
    for (const r of RULE_ORDER) {
      if (rules.has(r)) continue;
      m.set(r, tidyLibrary(library.tracks, { rules: new Set([r]), genreMap }).length);
    }
    return m;
  }, [library, rules, genreMap]);

  const grouped = useMemo(() => {
    const q = query.trim().toLocaleLowerCase();
    const list = changes.filter((c) => {
      if (filter !== 'all' && !c.rules.includes(filter)) return false;
      const t = byId.get(c.trackId);
      return !q || [t?.title, t?.artist, c.from, c.to].some(s => s?.toLocaleLowerCase().includes(q));
    });
    const m = new Map<string, Change[]>();
    for (const c of list) (m.get(c.trackId) ?? m.set(c.trackId, []).get(c.trackId)!).push(c);
    return [...m.entries()];
  }, [changes, filter, query, byId]);

  const chosen = useMemo(() => changes.filter((c) => !off.has(changeKey(c))), [changes, off]);
  const chosenTracks = new Set(chosen.map((c) => c.trackId)).size;

  if (!library) {
    return (
      <main className="kw tidy">
        <Head />
        <EmptyLibrary message="정리할 라이브러리를 먼저 넣어 주세요." onLoadSample={onLoadSample} />
      </main>
    );
  }

  const toggleRule = (r: TidyRule) =>
    setRules((s) => {
      const n = new Set(s);
      if (n.has(r)) n.delete(r);
      else n.add(r);
      return n;
    });
  const toggleOff = (keys: string[], value: boolean) =>
    setOff((s) => {
      const n = new Set(s);
      for (const k of keys) {
        if (value) n.delete(k);
        else n.add(k);
      }
      return n;
    });

  const exportJob = (): ExportJob => ({ baseName: '태그 정리', ...tidyExport(library.tracks, chosen), sourcePlatform: library.platform, folder: 'Crate reader' });
  const doCsv = () => {
    downloadText('태그 정리.csv', changesToCsv(library.tracks, chosen), 'text/csv');
    setNote(`변경 ${chosen.length}칸을 CSV로 내려받았어요. 엑셀에서 열어 확인하거나 다른 태그 편집기에서 참고하세요.`);
  };

  // 지금 보이는(걸러진) 제안과 그중 빼 둔 칸 수
  const shownKeys = grouped.flatMap(([, list]) => list.map(changeKey));
  const offShown = shownKeys.filter((k) => off.has(k)).length;
  const filtered = filter !== 'all' || !!query.trim();
  const changedGenres = rows.filter((r) => (genreMap.get(r.raw) ?? r.raw) !== r.raw).length;

  return (
    <main className="kw tidy">
      <Head />

      <section className="td-rules" aria-label="정리 규칙">
        {RULE_ORDER.map((r) => {
          const n = rules.has(r) ? (perRule.get(r) ?? 0) : (potential.get(r) ?? 0);
          return (
            <label key={r} className={`td-rule${rules.has(r) ? ' on' : ''}`}>
              <input type="checkbox" checked={rules.has(r)} onChange={() => toggleRule(r)} />
              <span className="td-rule-text">
                <b>
                  {RULES[r].label} <span className={`num small ${n ? 'td-n' : 'muted'}`}>{rules.has(r) ? n : `켜면 ${n}`}</span>
                </b>
                <span className="muted small">{RULES[r].desc}</span>
              </span>
            </label>
          );
        })}
      </section>

      {rules.has('genre') && rows.length > 0 && (
        <details className="td-genres">
          <summary>
            <b>장르 표</b> <span className="muted small">장르 {rows.length}종 · 바뀌는 표기 {changedGenres}종</span>
          </summary>
          <div className="td-genre-actions">
            <button className="ghost sm" onClick={() => setGenreTo(undefined)}>
              같은 장르 표기만 통일(기본)
            </button>
            <button className="ghost sm" onClick={() => setGenreTo(familyMap(rows))}>
              장르군 대표 이름으로 묶기
            </button>
            <button className="ghost sm" onClick={() => setGenreTo(new Map(rows.map((r) => [r.raw, r.raw])))}>
              장르는 그대로
            </button>
          </div>
          <p className="muted small">"장르군 대표 이름으로 묶기"는 Minimal → Techno처럼 세부 장르를 큰 장르로 합쳐요. 바꿀 이름은 칸에서 직접 고칠 수 있어요.</p>
          <table className="td-gtable">
            <thead>
              <tr>
                <th>지금 표기</th>
                <th className="num">곡</th>
                <th>장르군</th>
                <th>바꿀 이름</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const to = genreMap.get(r.raw) ?? r.raw;
                return (
                  <tr key={r.raw} className={to !== r.raw ? 'chg' : ''}>
                    <td>
                      <code>{r.raw}</code>
                    </td>
                    <td className="num">{r.count}</td>
                    <td className="muted small">{r.family ? familyLabel(r.family) : '–'}</td>
                    <td>
                      <input
                        value={to}
                        aria-label={`${r.raw} 바꿀 이름`}
                        onChange={(e) => {
                          const v = e.target.value;
                          setGenreTo((prev) => new Map(prev ?? rows.map((x) => [x.raw, x.suggested])).set(r.raw, v));
                        }}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </details>
      )}

      {changes.length > 0 || writing ? (
        <>
          <input
            className="search"
            type="search"
            aria-label="바꿀 내용 찾기"
            placeholder="곡, 아티스트, 바꿀 내용으로 찾기"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setLimit(PAGE);
            }}
          />
          <section className="match-summary" aria-label="규칙으로 거르기">
            <button className={`match-chip${filter === 'all' ? ' on' : ''}`} onClick={() => setFilter('all')}>
              전체 <b className="num">{new Set(changes.map((c) => c.trackId)).size}</b>곡
            </button>
            {RULE_ORDER.filter((r) => perRule.get(r)).map((r) => (
              <button key={r} className={`match-chip${filter === r ? ' on' : ''}`} onClick={() => setFilter(filter === r ? 'all' : r)}>
                {RULES[r].label} <b className="num">{perRule.get(r)}</b>
              </button>
            ))}
          </section>

          <section className="cr-bar td-bar" aria-label="고른 변경 적용">
            <span className="td-count" role="status">
              <b>{chosen.length.toLocaleString()}칸 선택됨</b> <span className="muted">{chosenTracks.toLocaleString()}곡</span>
            </span>
            <button className="ghost sm" disabled={!offShown} onClick={() => toggleOff(shownKeys, true)}>
              {filtered ? `걸러진 ${shownKeys.length.toLocaleString()}칸 선택` : '모두 선택'}
            </button>
            <button className="ghost sm td-none" disabled={offShown === shownKeys.length} onClick={() => toggleOff(shownKeys, false)}>
              {filtered ? `걸러진 ${shownKeys.length.toLocaleString()}칸 해제` : '모두 해제'}
            </button>
            {canWriteFolders() ? (
              <button className="btn-acc sm" disabled={!chosen.length} onClick={() => setWriting(true)} aria-expanded={writing}>
                음악 파일에 쓰기
              </button>
            ) : (
              <span className="muted small">음악 파일에 직접 쓰기는 Chrome·Edge(PC)에서 돼요.</span>
            )}
            <ExportButtons
              job={exportJob}
              platform={library.platform}
              formats={['rekordbox', 'traktor']}
              disabled={!chosen.length}
            />
            <button className="ghost sm" disabled={!chosen.length} onClick={doCsv}>
              변경 목록 CSV
            </button>
            {note && <span className="muted small cr-note">{note}</span>}
          </section>

          {writing && <LibraryWritePanel tracks={library.tracks} chosen={chosen} options={options} onClose={() => setWriting(false)} />}

          {!grouped.length && <p className="muted">찾는 내용과 맞는 변경이 없어요.</p>}
          <ol className="td-list">
            {grouped.slice(0, limit).map(([id, list]) => (
              <TrackChanges key={id} track={byId.get(id)!} changes={list} off={off} onToggle={toggleOff} />
            ))}
          </ol>
          {grouped.length > limit && (
            <button className="ghost sm" onClick={() => setLimit((l) => l + PAGE * 3)}>
              {Math.min(PAGE * 3, grouped.length - limit)}곡 더 보기
            </button>
          )}
        </>
      ) : (
        <p className="muted">켜진 규칙으로 바꿀 태그가 없어요. 깔끔하네요!</p>
      )}
    </main>
  );
}

function TrackChanges({ track, changes, off, onToggle }: { track: Track; changes: Change[]; off: Set<string>; onToggle: (keys: string[], value: boolean) => void }) {
  const keys = changes.map(changeKey);
  const allOn = keys.every((k) => !off.has(k));
  return (
    <li className="td-item">
      <TrackLine track={track} sub={track.genre || undefined}>
        <label className="gig-fix small">
          <input type="checkbox" checked={allOn} onChange={() => onToggle(keys, !allOn)} /> 이 곡
        </label>
      </TrackLine>
      <ul className="td-diffs">
        {changes.map((c) => {
          const k = changeKey(c);
          const on = !off.has(k);
          return (
            <li key={k} className={on ? '' : 'off'}>
              <label>
                <input type="checkbox" checked={on} onChange={() => onToggle([k], !on)} />
                <span className="td-field">{FIELD_LABEL[c.field]}</span>
                <span className="td-from"><small>변경 전 </small>{c.from || '(비어 있음)'}</span>
                <span className="td-arrow">→</span>
                <span className="td-to"><small>변경 후 </small>{c.to || '(지움)'}</span>
                <span className="td-why muted small">{c.rules.map((r) => RULES[r].label).join(' · ')}</span>
              </label>
            </li>
          );
        })}
      </ul>
    </li>
  );
}

function Head() {
  return (
    <section className="kw-head">
      <span className="eyebrow">태그 정리</span>
      <h1>태그·장르 정리</h1>
      <p className="muted">
        홍보 문구, 트랙 번호, 전부 대문자, 깨진 글자, 제각각인 장르 표기를 찾아 고칠 내용을 미리 보여 줘요. 고른 변경은 두 가지로 반영할 수 있어요.
      </p>
      <ul className="muted small td-ways">
        <li><b>음악 파일에 쓰기</b>(Chrome·Edge): 음악 폴더를 고르면 파일의 태그를 직접 고쳐요. 원본은 백업하고 되돌릴 수 있어요. DJ 앱에서는 태그를 다시 읽으면 보여요.</li>
        <li><b>Rekordbox XML·Traktor NML</b>: 음악 파일은 그대로 두고 DJ 앱의 곡 정보만 고칠 파일을 내려받아요. DJ 앱에서 가져와야 반영돼요.</li>
      </ul>
      <p className="muted small">
        라이브러리 없이 폴더만으로 정리하려면 <a href="#/folder">폴더 화면</a>의 "태그 정리" 탭을 쓰세요.
      </p>
    </section>
  );
}
