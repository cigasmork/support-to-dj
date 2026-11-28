import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { downloadText, safeFileName, toM3u8, toRekordboxXml } from '../lib/export';
import { storeLinks } from '../lib/gig/guides';
import type { ParsedLibrary, Track } from '../lib/library/types';
import { buildIndex, matchList, missingText, parseList, STATUS_LABEL, type MatchResult, type MatchStatus } from '../lib/match';
import { EmptyLibrary, TrackLine } from './common';

const DRAFT_KEY = 'match-draft';
const ORDER: MatchStatus[] = ['exact', 'version', 'likely', 'missing', 'unknown'];
const PAGE = 100;

function readDraft(): string {
  try {
    return sessionStorage.getItem(DRAFT_KEY) ?? '';
  } catch {
    return '';
  }
}
function writeDraft(s: string) {
  try {
    sessionStorage.setItem(DRAFT_KEY, s);
  } catch {
    /* 저장 못 해도 동작에는 지장 없음 */
  }
}

/** 행마다 사용자가 고른 것: 몇 번째 후보인지(-1 = 매칭 안 함), 플레이리스트에 넣을지 */
type Choice = { pick: number; include: boolean };

const fileInfo = (t: Track) => [t.fileType?.toUpperCase(), t.bitrateKbps ? `${t.bitrateKbps}kbps` : undefined, t.mix && t.mix !== 'Original Mix' ? t.mix : undefined].filter(Boolean).join(' · ');

export function MatchView({ library, onLoadSample }: { library: ParsedLibrary | undefined; onLoadSample: () => void }) {
  const [text, setText] = useState(readDraft);
  const deferred = useDeferredValue(text);
  const [choices, setChoices] = useState<Map<number, Choice>>(new Map());
  const [filter, setFilter] = useState<MatchStatus | 'all'>('all');
  const [limit, setLimit] = useState(PAGE);
  const [name, setName] = useState(() => `목록 매칭 ${new Date().toISOString().slice(0, 10)}`);
  const [note, setNote] = useState<string>();
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => writeDraft(text), [text]);

  const index = useMemo(() => (library ? buildIndex(library.tracks) : undefined), [library]);
  const results = useMemo(() => (index ? matchList(index, parseList(deferred)) : []), [index, deferred]);
  // 목록이나 라이브러리가 바뀌면 고른 것을 초기화
  useEffect(() => {
    setChoices(new Map());
    setLimit(PAGE);
  }, [results]);

  const choiceOf = (r: MatchResult): Choice =>
    choices.get(r.item.line) ?? { pick: r.candidates.length && r.status !== 'missing' ? 0 : -1, include: r.status === 'exact' };
  const setChoice = (line: number, c: Choice) => setChoices((m) => new Map(m).set(line, c));

  const counts = useMemo(() => {
    const c: Record<MatchStatus, number> = { exact: 0, version: 0, likely: 0, missing: 0, unknown: 0 };
    for (const r of results) c[r.status]++;
    return c;
  }, [results]);

  // 내보낼 곡: 체크된 행의 고른 후보, 목록 순서대로, 같은 곡은 한 번만
  const picked = useMemo(() => {
    const seen = new Set<string>();
    const out: Track[] = [];
    for (const r of results) {
      const c = choiceOf(r);
      const t = c.include && c.pick >= 0 ? r.candidates[c.pick]?.track : undefined;
      if (t && !seen.has(t.id)) {
        seen.add(t.id);
        out.push(t);
      }
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [results, choices]);

  if (!library) {
    return (
      <main className="kw match">
        <Head />
        <EmptyLibrary message="목록을 맞춰 볼 라이브러리를 먼저 넣어 주세요." onLoadSample={onLoadSample} />
      </main>
    );
  }

  const shown = filter === 'all' ? results : results.filter((r) => r.status === filter);
  const missing = missingText(results);

  const doExport = (kind: 'm3u8' | 'xml') => {
    const byId = new Map(library.tracks.map((t) => [t.id, t]));
    const r =
      kind === 'm3u8'
        ? toM3u8(name, picked)
        : toRekordboxXml([{ name, trackIds: picked.map((t) => t.id) }], byId, { sourcePlatform: library.platform, folder: '목록 매칭' });
    if (!r.written) return setNote('파일 경로가 있는 곡이 없어서 내보낼 수 없어요.');
    downloadText(`${safeFileName(name)}.${kind === 'm3u8' ? 'm3u8' : 'xml'}`, r.text, kind === 'm3u8' ? 'audio/x-mpegurl' : 'application/xml');
    setNote(`${r.written}곡을 내보냈어요${r.skippedNoLocation ? ` (경로 없는 ${r.skippedNoLocation}곡 제외)` : ''}.`);
  };

  const copyMissing = async () => {
    try {
      await navigator.clipboard.writeText(missing);
      setNote(`없는 곡 ${counts.missing}개를 복사했어요.`);
    } catch {
      downloadText(`${safeFileName(name)} - 없는 곡.txt`, missing);
      setNote('클립보드를 쓸 수 없어서 파일로 내려받았어요.');
    }
  };

  const loadFile = async (f: File | undefined) => {
    if (!f) return;
    setText(await f.text());
  };

  const fillExample = () => {
    // 라이브러리에서 몇 곡을 골라 표기를 흐트러뜨리고, 없는 곡·ID를 섞는다
    const ts = library.tracks;
    const p = (i: number) => ts[(i * 37) % ts.length];
    const lines = [
      `1. ${p(1).artist} - ${p(1).title}`,
      `[00:05:12] ${p(2).artist.toUpperCase()} – ${p(2).title} (Extended Mix) [Some Label]`,
      `${p(3).title} - ${p(3).artist}`,
      `${p(4).artist} - ${p(4).title} (Someone Remix)`,
      `${p(5).artist} - ${p(5).title.slice(0, -1)}`,
      'Floating Points - Silhouettes (I, II & III)',
      'ID - ID',
      `${p(6).title}`,
      'Bonobo - Kerala (Dixon Edit)',
    ];
    setText(lines.join('\n'));
  };

  return (
    <main className="kw match">
      <Head />

      <section className="match-input">
        <label className="kw-label" htmlFor="match-text">
          목록 붙여 넣기
        </label>
        <textarea
          id="match-text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={8}
          spellCheck={false}
          placeholder={'한 줄에 한 곡씩. 예)\n1. Bicep - Glue\n[00:12:30] Peggy Gou – Starry Night (Extended Mix) [Label]\nStrings of Life by Rhythim Is Rhythim\n\nm3u, CSV(아티스트·제목 열)도 그대로 붙여 넣으면 됩니다.'}
        />
        <div className="match-input-actions">
          <button className="ghost sm" onClick={() => fileRef.current?.click()}>
            파일에서 불러오기
          </button>
          <input ref={fileRef} type="file" accept=".txt,.csv,.tsv,.m3u,.m3u8,text/plain,text/csv" hidden onChange={(e) => loadFile(e.target.files?.[0])} />
          <button className="ghost sm" onClick={fillExample}>
            예시 목록 넣기
          </button>
          {text && (
            <button className="ghost sm" onClick={() => setText('')}>
              지우기
            </button>
          )}
          <span className="muted small">
            {library.tracks.length.toLocaleString()}곡 라이브러리와 맞춰 봐요 · 목록은 이 탭에만 남아요
          </span>
        </div>
      </section>

      {results.length > 0 && (
        <>
          <section className="match-summary" aria-label="결과 요약">
            <button className={`match-chip${filter === 'all' ? ' on' : ''}`} onClick={() => setFilter('all')}>
              전체 <b className="num">{results.length}</b>
            </button>
            {ORDER.filter((s) => counts[s]).map((s) => (
              <button key={s} className={`match-chip st-${s}${filter === s ? ' on' : ''}`} onClick={() => setFilter(filter === s ? 'all' : s)}>
                {STATUS_LABEL[s]} <b className="num">{counts[s]}</b>
              </button>
            ))}
          </section>

          <section className="match-export">
            <label className="match-name">
              <span className="kw-label">플레이리스트 이름</span>
              <input value={name} onChange={(e) => setName(e.target.value)} />
            </label>
            <div className="gig-actions">
              <span className="muted small">체크한 {picked.length}곡을:</span>
              <button className="ghost sm" onClick={() => doExport('m3u8')} disabled={!picked.length}>
                m3u8
              </button>
              <button className="ghost sm" onClick={() => doExport('xml')} disabled={!picked.length}>
                Rekordbox XML
              </button>
              <button className="ghost sm" onClick={copyMissing} disabled={!counts.missing}>
                없는 곡 {counts.missing}개 복사
              </button>
            </div>
            {note && <p className="muted small gig-note">{note}</p>}
            {(counts.version > 0 || counts.likely > 0) && (
              <p className="muted small">"다른 버전"과 "확인 필요"는 맞는 곡인지 보고 체크해 주세요. 다른 후보가 있으면 고를 수 있어요.</p>
            )}
          </section>

          <ol className="match-list">
            {shown.slice(0, limit).map((r) => (
              <Row key={r.item.line} r={r} choice={choiceOf(r)} onChange={(c) => setChoice(r.item.line, c)} />
            ))}
          </ol>
          {shown.length > limit && (
            <button className="ghost sm" onClick={() => setLimit((l) => l + PAGE)}>
              {Math.min(PAGE, shown.length - limit)}줄 더 보기
            </button>
          )}
        </>
      )}
    </main>
  );
}

function Row({ r, choice, onChange }: { r: MatchResult; choice: Choice; onChange: (c: Choice) => void }) {
  const t = choice.pick >= 0 ? r.candidates[choice.pick] : undefined;
  const { artist, title, mix } = r.item;
  const showStores = r.status === 'missing' || r.status === 'version' || (choice.pick < 0 && r.status !== 'unknown');
  return (
    <li className={`match-row st-${r.status}${choice.include && t ? ' in' : ''}`}>
      <div className="match-q">
        <span className="match-line num muted small">{r.item.line}</span>
        <span className={`match-badge st-${r.status}`}>{STATUS_LABEL[r.status]}</span>
        <span className="match-raw" title={r.item.raw}>
          {artist ? <span className="muted">{artist} – </span> : null}
          {title}
          {mix ? <span className="muted"> ({mix})</span> : null}
        </span>
      </div>
      <div className="match-a">
        {t ? (
          <TrackLine track={t.track} sub={fileInfo(t.track) || undefined}>
            <span className="match-score num muted small" title="일치 점수">
              {Math.round(t.score * 100)}
            </span>
            <label className="gig-fix small">
              <input type="checkbox" checked={choice.include} onChange={(e) => onChange({ ...choice, include: e.target.checked })} /> 넣기
            </label>
          </TrackLine>
        ) : (
          <p className="muted small match-none">
            {r.status === 'unknown' ? '아직 공개 안 된 곡이라 찾지 않았어요.' : r.candidates.length ? '매칭하지 않음' : '라이브러리에 없어요.'}
          </p>
        )}
        <div className="match-tools">
          {r.candidates.length > 1 || (r.candidates.length === 1 && r.status === 'missing') || (r.candidates.length && choice.pick < 0) ? (
            <select
              aria-label="다른 후보"
              value={choice.pick}
              onChange={(e) => {
                const pick = Number(e.target.value);
                onChange({ pick, include: pick >= 0 });
              }}
            >
              {r.candidates.map((c, i) => (
                <option key={c.track.id} value={i}>
                  {c.track.artist} – {c.track.title}
                  {c.track.mix && c.track.mix !== 'Original Mix' ? ` (${c.track.mix})` : ''} · {fileInfo(c.track)} · {Math.round(c.score * 100)}
                </option>
              ))}
              <option value={-1}>매칭 안 함</option>
            </select>
          ) : null}
          {showStores && r.status !== 'unknown' && (
            <span className="gig-stores small">
              {storeLinks(artist, mix ? `${title} ${mix}` : title).map((l) => (
                <a key={l.name} href={l.url} target="_blank" rel="noreferrer noopener">
                  {l.name}
                </a>
              ))}
            </span>
          )}
        </div>
      </div>
    </li>
  );
}

function Head() {
  return (
    <section className="kw-head">
      <span className="eyebrow">목록 매칭</span>
      <h1>이 목록, 나한테 있나?</h1>
      <p className="muted">
        신청곡, 다른 DJ의 트랙리스트, 스트리밍 플레이리스트를 붙여 넣으면 내 라이브러리에서 같은 곡을 찾아요. 가진 곡은 플레이리스트로 내보내고, 없는 곡은 구매처
        링크와 함께 목록으로 남겨요. 표기가 조금 달라도(대소문자, 악센트, feat., 순서 뒤바뀜, 오타) 찾아요.
      </p>
    </section>
  );
}
