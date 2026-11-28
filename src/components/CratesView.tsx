import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AUTO_GROUPS,
  autoCrates,
  CAMELOT_ORDER,
  defaultRule,
  describeRule,
  evalCrate,
  FIELD_LABEL,
  FIELD_OPS,
  makeContext,
  newCrateId,
  OP_LABEL,
  SORT_LABEL,
  WHERE_LABEL,
  type CrateDef,
  type Field,
  type Rule,
  type SortKey,
} from '../lib/crates';
import { cratesToRekordboxXml, cratesToZip, type CrateOut } from '../lib/crates/export';
import { downloadText, safeFileName, toM3u8, toRekordboxXml } from '../lib/export';
import { FAMILIES, genreFamily, type FamilyId } from '../lib/genre/families';
import { energyLabel } from '../lib/harmony/energy';
import type { ParsedLibrary, Track } from '../lib/library/types';
import { loadCrates, saveCrates } from '../lib/store/db';
import { EmptyLibrary, TrackLine } from './common';

const PAGE = 60;
const MY = '내 크레이트';

function download(name: string, data: Uint8Array, mime: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([data as BlobPart], { type: mime }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

export function CratesView({ library, onLoadSample }: { library: ParsedLibrary | undefined; onLoadSample: () => void }) {
  const [mine, setMine] = useState<CrateDef[]>([]);
  const loaded = useRef(false);
  const [selId, setSelId] = useState<string>();
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<Set<string>>(new Set([MY, '장르']));
  const [note, setNote] = useState<string>();
  const detailRef = useRef<HTMLElement>(null);

  useEffect(() => {
    let alive = true;
    loadCrates<CrateDef>().then((d) => {
      if (!alive) return;
      setMine(d);
      loaded.current = true;
    });
    return () => {
      alive = false;
    };
  }, []);
  const updateMine = (fn: (d: CrateDef[]) => CrateDef[]) =>
    setMine((d) => {
      const next = fn(d);
      if (loaded.current) saveCrates(next);
      return next;
    });

  const ctx = useMemo(() => (library ? makeContext(library) : undefined), [library]);
  const autos = useMemo(() => (library && ctx ? autoCrates(library, ctx) : []), [library, ctx]);
  const mineEval = useMemo(
    () => (library && ctx ? mine.map((def) => ({ def, tracks: evalCrate(def, library.tracks, ctx) })) : []),
    [mine, library, ctx],
  );
  const all = useMemo(() => [...mineEval, ...autos], [mineEval, autos]);
  const byId = useMemo(() => new Map(all.map((c) => [c.def.id, c])), [all]);

  if (!library || !ctx) {
    return (
      <main className="kw crates">
        <Head />
        <EmptyLibrary message="크레이트를 만들 라이브러리를 먼저 넣어 주세요." onLoadSample={onLoadSample} />
      </main>
    );
  }

  const sel = (selId && byId.get(selId)) || all[0];
  const groups: [string, typeof all][] = [[MY, mineEval], ...AUTO_GROUPS.map((g) => [g, autos.filter((a) => a.def.group === g)] as [string, typeof all])];

  const select = (id: string) => {
    setSelId(id);
    setNote(undefined);
    // 좁은 화면에서는 목록 아래에 있는 상세로 내려간다
    if (window.matchMedia('(max-width: 860px)').matches) requestAnimationFrame(() => detailRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  };

  const newCrate = (from?: CrateDef) => {
    const def: CrateDef = from
      ? { ...from, id: newCrateId(), name: `${from.name} (내 것)`, group: undefined, rules: from.rules.map((r) => ({ ...r, list: r.list && [...r.list] })) }
      : { id: newCrateId(), name: '새 크레이트', match: 'all', rules: [defaultRule('bpm')], sort: 'bpm' };
    updateMine((d) => [def, ...d]);
    setOpen((o) => new Set(o).add(MY));
    select(def.id);
  };

  const toggleCheck = (id: string) =>
    setChecked((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const outs = (): CrateOut[] =>
    all.filter((c) => checked.has(c.def.id)).map((c) => ({ name: c.def.name, group: c.def.group ?? MY, tracks: c.tracks }));

  const exportChecked = (kind: 'zip' | 'xml') => {
    const o = outs();
    if (kind === 'zip') {
      const r = cratesToZip(o);
      if (!r.files) return setNote('파일 경로가 있는 곡이 없어서 내보낼 수 없어요.');
      download('smart-crates.zip', r.zip, 'application/zip');
      setNote(`크레이트 ${r.files}개를 m3u8로 묶었어요${r.skippedNoLocation ? ` (경로 없는 곡 ${r.skippedNoLocation}개 제외)` : ''}.`);
    } else {
      const r = cratesToRekordboxXml(o, library.platform);
      if (!r.written) return setNote('파일 경로가 있는 곡이 없어서 내보낼 수 없어요.');
      downloadText('smart-crates.xml', r.text, 'application/xml');
      setNote(`크레이트 ${o.length}개(곡 ${r.written}개)를 Rekordbox XML의 "Smart crates" 폴더로 내보냈어요.`);
    }
  };

  return (
    <main className="kw crates">
      <Head />

      <section className="cr-bar">
        <span className="muted small">
          {checked.size ? `선택한 크레이트 ${checked.size}개를` : '왼쪽에서 체크한 크레이트를 한 번에'}
        </span>
        <button className="ghost sm" disabled={!checked.size} onClick={() => exportChecked('zip')}>
          m3u8 묶음(ZIP)
        </button>
        <button className="ghost sm" disabled={!checked.size} onClick={() => exportChecked('xml')}>
          Rekordbox XML
        </button>
        {checked.size > 0 && (
          <button className="link small" onClick={() => setChecked(new Set())}>
            선택 해제
          </button>
        )}
        {note && <span className="muted small cr-note">{note}</span>}
      </section>

      <div className="cr-grid">
        <nav className="cr-list" aria-label="크레이트 목록">
          <button className="btn-acc cr-new" onClick={() => newCrate()}>
            + 새 크레이트
          </button>
          {groups.map(([g, list]) => {
            if (g !== MY && !list.length) return null;
            const isOpen = open.has(g);
            const allChecked = list.length > 0 && list.every((c) => checked.has(c.def.id));
            return (
              <section key={g} className="cr-group">
                <div className="cr-group-head">
                  <button
                    className="cr-group-toggle"
                    aria-expanded={isOpen}
                    onClick={() =>
                      setOpen((o) => {
                        const n = new Set(o);
                        if (n.has(g)) n.delete(g);
                        else n.add(g);
                        return n;
                      })
                    }
                  >
                    <span className="cr-caret">{isOpen ? '▾' : '▸'}</span> {g} <span className="muted small">{list.length}</span>
                  </button>
                  {list.length > 0 && (
                    <button
                      className="link small"
                      onClick={() =>
                        setChecked((s) => {
                          const n = new Set(s);
                          for (const c of list) {
                            if (allChecked) n.delete(c.def.id);
                            else n.add(c.def.id);
                          }
                          return n;
                        })
                      }
                    >
                      {allChecked ? '모두 해제' : '모두 선택'}
                    </button>
                  )}
                </div>
                {isOpen && (
                  <ul>
                    {g === MY && !list.length && <li className="muted small cr-emptymine">규칙을 직접 정해 만든 크레이트가 여기 남아요(이 브라우저에 저장).</li>}
                    {list.map((c) => (
                      <li key={c.def.id} className={`cr-item${sel?.def.id === c.def.id ? ' on' : ''}`}>
                        <input type="checkbox" aria-label={`${c.def.name} 내보내기 선택`} checked={checked.has(c.def.id)} onChange={() => toggleCheck(c.def.id)} />
                        <button onClick={() => select(c.def.id)}>
                          <span className="cr-item-name">{c.def.name}</span>
                          <span className="num muted small">{c.tracks.length}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            );
          })}
        </nav>

        <section className="cr-detail" ref={detailRef}>
          {sel && (
            <Detail
              key={sel.def.id}
              crate={sel}
              library={library}
              energyOf={(t) => ctx.energies.get(t.id)}
              mine={!sel.def.group}
              onChange={(fn) => updateMine((d) => d.map((x) => (x.id === sel.def.id ? fn(x) : x)))}
              onDelete={() => {
                updateMine((d) => d.filter((x) => x.id !== sel.def.id));
                setChecked((s) => {
                  const n = new Set(s);
                  n.delete(sel.def.id);
                  return n;
                });
                setSelId(undefined);
              }}
              onCopy={() => newCrate(sel.def)}
            />
          )}
        </section>
      </div>
    </main>
  );
}

function Detail({
  crate,
  library,
  energyOf,
  mine,
  onChange,
  onDelete,
  onCopy,
}: {
  crate: { def: CrateDef; tracks: Track[] };
  library: ParsedLibrary;
  energyOf: (t: Track) => { value: number; estimated: boolean } | undefined;
  mine: boolean;
  onChange: (fn: (d: CrateDef) => CrateDef) => void;
  onDelete: () => void;
  onCopy: () => void;
}) {
  const { def, tracks } = crate;
  const [limit, setLimit] = useState(PAGE);
  const [note, setNote] = useState<string>();
  // 항상 최신 정의에 덮어쓴다(빠르게 여러 번 바꿔도 앞의 변경이 사라지지 않게)
  const set = (p: Partial<CrateDef> | ((d: CrateDef) => Partial<CrateDef>)) => onChange((d) => ({ ...d, ...(typeof p === 'function' ? p(d) : p) }));
  const setRule = (i: number, fn: (r: Rule) => Rule) => set((d) => ({ rules: d.rules.map((x, k) => (k === i ? fn(x) : x)) }));

  const doExport = (kind: 'm3u8' | 'xml') => {
    const r =
      kind === 'm3u8'
        ? toM3u8(def.name, tracks)
        : toRekordboxXml([{ name: def.name, trackIds: tracks.map((t) => t.id), path: [def.group ?? MY] }], tracks, { sourcePlatform: library.platform, folder: 'Smart crates' });
    if (!r.written) return setNote('파일 경로가 있는 곡이 없어서 내보낼 수 없어요.');
    downloadText(`${safeFileName(def.name)}.${kind === 'm3u8' ? 'm3u8' : 'xml'}`, r.text, kind === 'm3u8' ? 'audio/x-mpegurl' : 'application/xml');
    setNote(`${r.written}곡을 내보냈어요${r.skippedNoLocation ? ` (경로 없는 ${r.skippedNoLocation}곡 제외)` : ''}.`);
  };

  const side = (t: Track) => {
    switch (def.sort) {
      case 'added':
        return t.dateAdded ?? '–';
      case 'played':
        return t.lastPlayed ?? '안 틈';
      case 'plays':
        return `${t.playCount ?? 0}회`;
      case 'rating':
        return t.rating ? '★'.repeat(t.rating) : '–';
      default: {
        const e = energyOf(t);
        return e ? `E${energyLabel(e)}` : '';
      }
    }
  };

  return (
    <div className="cr-card">
      <div className="cr-card-head">
        {mine ? (
          <input className="cr-name" value={def.name} onChange={(e) => set({ name: e.target.value })} aria-label="크레이트 이름" />
        ) : (
          <h2>{def.name}</h2>
        )}
        <span className="num cr-count">{tracks.length.toLocaleString()}곡</span>
      </div>

      {mine ? (
        <div className="cr-rules">
          <div className="cr-rules-top">
            <label>
              <select value={def.match} onChange={(e) => set({ match: e.target.value as CrateDef['match'] })}>
                <option value="all">모든 규칙을 만족</option>
                <option value="any">규칙 중 하나라도 만족</option>
              </select>
            </label>
          </div>
          {def.rules.map((r, i) => (
            <RuleRow key={i} rule={r} library={library} onChange={(fn) => setRule(i, fn)} onRemove={() => set((d) => ({ rules: d.rules.filter((_, k) => k !== i) }))} />
          ))}
          <label className="cr-add">
            <select
              value=""
              onChange={(e) => {
                const f = e.target.value as Field;
                if (f) set((d) => ({ rules: [...d.rules, defaultRule(f, library)] }));
              }}
            >
              <option value="">+ 규칙 추가</option>
              {(Object.keys(FIELD_LABEL) as Field[]).map((f) => (
                <option key={f} value={f}>
                  {FIELD_LABEL[f]}
                </option>
              ))}
            </select>
          </label>
          <div className="cr-opts">
            <label>
              정렬
              <select value={def.sort} onChange={(e) => set({ sort: e.target.value as SortKey })}>
                {(Object.keys(SORT_LABEL) as SortKey[]).map((s) => (
                  <option key={s} value={s}>
                    {SORT_LABEL[s]}
                  </option>
                ))}
              </select>
              <select value={def.desc ? 'desc' : 'asc'} onChange={(e) => set({ desc: e.target.value === 'desc' })} aria-label="정렬 방향">
                <option value="asc">오름차순</option>
                <option value="desc">내림차순</option>
              </select>
            </label>
            <label>
              최대
              <input
                type="number"
                min={1}
                placeholder="제한 없음"
                value={def.limit ?? ''}
                onChange={(e) => set({ limit: e.target.value ? Math.max(1, Math.floor(Number(e.target.value))) : undefined })}
              />
              곡
            </label>
          </div>
        </div>
      ) : (
        <div className="cr-rules auto">
          <ul>
            {def.rules.map((r, i) => (
              <li key={i}>{describeRule(r, library)}</li>
            ))}
            <li className="muted">
              정렬: {SORT_LABEL[def.sort]}
              {def.desc ? ' (내림차순)' : ''}
              {def.limit ? ` · 최대 ${def.limit}곡` : ''}
            </li>
          </ul>
        </div>
      )}

      <div className="gig-actions">
        <span className="muted small">이 크레이트를:</span>
        <button className="ghost sm" onClick={() => doExport('m3u8')} disabled={!tracks.length}>
          m3u8
        </button>
        <button className="ghost sm" onClick={() => doExport('xml')} disabled={!tracks.length}>
          Rekordbox XML
        </button>
        {mine ? (
          <button className="ghost sm cr-del" onClick={onDelete}>
            크레이트 삭제
          </button>
        ) : (
          <button className="ghost sm" onClick={onCopy}>
            복사해서 규칙 고치기
          </button>
        )}
      </div>
      {note && <p className="muted small gig-note">{note}</p>}

      {tracks.length ? (
        <ol className="cr-tracks">
          {tracks.slice(0, limit).map((t) => (
            <li key={t.id}>
              <TrackLine track={t} sub={t.genre || undefined}>
                <span className="muted small num cr-side">{side(t)}</span>
              </TrackLine>
            </li>
          ))}
        </ol>
      ) : (
        <p className="muted cr-empty">{def.rules.length ? '규칙에 맞는 곡이 없어요.' : '규칙을 하나 이상 추가해 주세요.'}</p>
      )}
      {tracks.length > limit && (
        <button className="ghost sm" onClick={() => setLimit((l) => l + PAGE * 3)}>
          {Math.min(PAGE * 3, tracks.length - limit)}곡 더 보기
        </button>
      )}
    </div>
  );
}

function num(v: string): number | undefined {
  if (v.trim() === '') return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

function RuleRow({ rule: r, library, onChange, onRemove }: { rule: Rule; library: ParsedLibrary; onChange: (fn: (r: Rule) => Rule) => void; onRemove: () => void }) {
  const ops = FIELD_OPS[r.field];
  const toggle = (v: string) =>
    onChange((cur) => {
      const list = cur.list ?? [];
      return { ...cur, list: list.includes(v) ? list.filter((x) => x !== v) : [...list, v] };
    });
  // 입력값은 이벤트 안에서 먼저 꺼내 둔다
  const patch = (p: Partial<Rule>) => onChange((cur) => ({ ...cur, ...p }));
  const famIds = useMemo(() => {
    const present = new Set<string>();
    // 라이브러리에 있는 장르군만 보여 준다
    for (const t of library.tracks) {
      const f = familyOf(t.genre);
      present.add(f ?? 'none');
    }
    return [...(Object.keys(FAMILIES) as FamilyId[]).filter((f) => present.has(f)), ...(present.has('none') ? ['none'] : [])];
  }, [library]);

  return (
    <div className="cr-rule">
      <div className="cr-rule-head">
        <select value={r.field} onChange={(e) => {
            const f = e.target.value as Field;
            onChange(() => defaultRule(f, library));
          }} aria-label="필드">
          {(Object.keys(FIELD_LABEL) as Field[]).map((f) => (
            <option key={f} value={f}>
              {FIELD_LABEL[f]}
            </option>
          ))}
        </select>
        {ops.length > 1 && (
          <select value={r.op} onChange={(e) => patch({ op: e.target.value as Rule['op'] })} aria-label="조건">
            {ops.map((o) => (
              <option key={o} value={o}>
                {OP_LABEL[o]}
              </option>
            ))}
          </select>
        )}
        {ops.length === 1 && ops[0] !== 'between' && <span className="muted small">{OP_LABEL[ops[0]]}</span>}

        {r.op === 'between' && (
          <span className="cr-range">
            <input type="number" placeholder="최소" value={r.min ?? ''} onChange={(e) => patch({ min: num(e.target.value) })} aria-label="최소" />
            <span className="muted">~</span>
            <input type="number" placeholder="최대" value={r.max ?? ''} onChange={(e) => patch({ max: num(e.target.value) })} aria-label="최대" />
          </span>
        )}
        {(r.op === 'within' || r.op === 'olderThan') && (
          <span className="cr-range">
            <input type="number" min={1} value={r.days ?? ''} onChange={(e) => patch({ days: num(e.target.value) })} aria-label="일 수" />
            <span className="muted small">일</span>
          </span>
        )}
        {(r.field === 'genre' || r.field === 'text') && (
          <>
            {r.field === 'text' && (
              <select value={r.where ?? 'any'} onChange={(e) => patch({ where: e.target.value as Rule['where'] })} aria-label="볼 칸">
                {(Object.keys(WHERE_LABEL) as NonNullable<Rule['where']>[]).map((w) => (
                  <option key={w} value={w}>
                    {WHERE_LABEL[w]}
                  </option>
                ))}
              </select>
            )}
            <input className="cr-text" placeholder="쉼표로 여러 개" value={r.text ?? ''} onChange={(e) => patch({ text: e.target.value })} aria-label="찾을 글자" />
          </>
        )}
        {r.field === 'playlist' && (
          <select value={r.list?.[0] ?? ''} onChange={(e) => patch({ list: [e.target.value] })} aria-label="플레이리스트">
            {library.playlists.map((p) => (
              <option key={p.id} value={p.id}>
                {[...p.path, p.name].join(' / ')}
              </option>
            ))}
          </select>
        )}
        <button className="cr-x" onClick={onRemove} aria-label="규칙 삭제" title="규칙 삭제">
          ✕
        </button>
      </div>

      {r.field === 'family' && (
        <div className="cr-chips">
          {famIds.map((f) => (
            <button key={f} className={`cr-chip${r.list?.includes(f) ? ' on' : ''}`} onClick={() => toggle(f)}>
              {f === 'none' ? '장르 없음' : FAMILIES[f as FamilyId].label}
            </button>
          ))}
        </div>
      )}
      {r.field === 'key' && (
        <div className="cr-chips cr-keys">
          {CAMELOT_ORDER.map((k) => (
            <button key={k} className={`cr-chip num${r.list?.includes(k) ? ' on' : ''}`} onClick={() => toggle(k)}>
              {k}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

const familyOf = (g: string | undefined) => genreFamily(g)?.id;

function Head() {
  return (
    <section className="kw-head">
      <span className="eyebrow">Smart crates</span>
      <h1>규칙으로 만드는 크레이트</h1>
      <p className="muted">
        장르, 템포, 키, 에너지, 추가한 날, 재생 기록으로 곡을 자동으로 묶어요. 규칙만 저장하니 라이브러리를 새로 넣으면 내용이 저절로 바뀌어요. 여러 크레이트를 골라
        m3u8 묶음이나 폴더가 있는 Rekordbox XML로 한 번에 내보낼 수 있어요.
      </p>
    </section>
  );
}
