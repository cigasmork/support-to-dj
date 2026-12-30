import { useMemo, useState } from 'react';
import { addedByYear, bpmHistogram } from '../lib/library/charts';
import { camelotToNoteName } from '../lib/library/keys';
import type { LibrarySummary } from '../lib/library/summary';
import type { Track } from '../lib/library/types';
import { keyHue } from './KeyChip';

/** 통계 탭의 그래프: BPM 분포, 키 분포(카멜롯 휠), 장르, 추가한 해 */
export function StatsBoard({ tracks, summary }: { tracks: Track[]; summary: LibrarySummary }) {
  const bpm = useMemo(() => bpmHistogram(tracks), [tracks]);
  const years = useMemo(() => addedByYear(tracks), [tracks]);
  const named = summary.genres.reduce((a, g) => a + g.count, 0);
  const withGenre = useMemo(() => tracks.filter((t) => t.genre).length, [tracks]);
  const genres = withGenre > named ? [...summary.genres, { name: '그 밖의 장르', count: withGenre - named }] : summary.genres;
  const maxGenre = Math.max(1, ...genres.map((g) => g.count));
  const outside = [bpm.below && `${bpm.bins[0].from} BPM보다 느린 곡 ${bpm.below}개`, bpm.above && `${bpm.bins[bpm.bins.length - 1].to} BPM 이상인 곡 ${bpm.above}개`].filter(Boolean).join(', ');
  const wide = bpm.bins.length > 0 && bpm.bins[0].to - bpm.bins[0].from > 1;

  return (
    <section className="board">
      <Card title="BPM 분포" note={summary.bpmMedian ? `중앙값 ${Math.round(summary.bpmMedian)} BPM` : undefined} className="wide">
        {bpm.bins.length ? (
          <Columns
            data={bpm.bins.map((b) => ({ label: String(b.from), name: wide ? `${b.from}~${b.to - 1} BPM` : `${b.from} BPM`, count: b.count }))}
            mark={summary.bpmMedian === undefined ? undefined : { at: (summary.bpmMedian - bpm.bins[0].from) / (bpm.bins[bpm.bins.length - 1].to - bpm.bins[0].from) }}
          />
        ) : (
          <p className="muted small">BPM이 있는 곡이 없어요.</p>
        )}
        {outside && <p className="muted small">그래프 밖: {outside}</p>}
      </Card>
      <Card title="키 분포" note="바깥 장조(B) · 안쪽 단조(A)" className="tall">
        <KeyRing keys={summary.keys} />
      </Card>
      <Card title="장르">
        {genres.length ? (
          <ol className="rank">
            {genres.map((g) => (
              <li key={g.name}>
                <span className="rank-name" title={g.name}>
                  {g.name}
                </span>
                <span className="rank-bar">
                  <i style={{ width: `${(g.count / maxGenre) * 100}%` }} />
                </span>
                <span className="num">{g.count.toLocaleString()}</span>
              </li>
            ))}
          </ol>
        ) : (
          <p className="muted small">장르가 적힌 곡이 없어요.</p>
        )}
      </Card>
      <Card title="추가한 해">
        {years.length ? <Columns data={years.map((y) => ({ label: String(y.year), name: `${y.year}년`, count: y.count }))} /> : <p className="muted small">추가한 날짜가 없어요.</p>}
      </Card>
    </section>
  );
}

function Card({ title, note, className = '', children }: { title: string; note?: string; className?: string; children: React.ReactNode }) {
  return (
    <div className={`card ${className}`}>
      <h2>
        {title}
        {note && <span className="muted small">{note}</span>}
      </h2>
      {children}
    </div>
  );
}

/** 세로 막대. 가장 큰 값만 막대 위에 적고, 나머지는 가리키거나 표로 본다 */
function Columns({ data, mark }: { data: { label: string; name: string; count: number }[]; mark?: { at: number } }) {
  const [at, setAt] = useState<number>();
  const max = Math.max(1, ...data.map((d) => d.count));
  const peak = data.findIndex((d) => d.count === max);
  // 눈금 글자가 겹치지 않게 최대 8개쯤만 적는다
  const every = Math.ceil(data.length / 8);
  return (
    <>
      <div className="cols" onPointerLeave={() => setAt(undefined)}>
        {data.map((d, i) => (
          <div key={d.label} className={`col${at === i ? ' on' : ''}`} onPointerEnter={() => setAt(i)}>
            <span className="col-plot">
              {(at ?? peak) === i && <b>{d.count.toLocaleString()}</b>}
              <i style={{ height: `${(d.count / max) * 100}%` }} />
            </span>
            <span className="col-label">{i % every === 0 ? d.label : ''}</span>
          </div>
        ))}
        {mark && <span className="cols-mark" style={{ left: `${mark.at * 100}%` }} aria-hidden />}
        {at !== undefined && (
          <span className="cols-tip" style={at < data.length / 2 ? { left: `${((at + 1) / data.length) * 100}%` } : { right: `${(1 - at / data.length) * 100}%` }}>
            <b>{data[at].count.toLocaleString()}곡</b> {data[at].name}
          </span>
        )}
      </div>
      <Table rows={data.map((d) => [d.name, d.count])} />
    </>
  );
}

function Table({ rows }: { rows: [string, number][] }) {
  return (
    <details className="as-table">
      <summary>표로 보기</summary>
      <div>
        {rows.map(([k, n]) => (
          <span key={k}>
            <span className="muted">{k}</span> {n.toLocaleString()}
          </span>
        ))}
      </div>
    </details>
  );
}

const C = 160;
const RINGS = { A: [46, 92], B: [96, 142] } as const;
const sector = (n: number, r0: number, r1: number) => {
  const gap = 0.018;
  const a0 = ((n * 30 - 15) * Math.PI) / 180 + gap;
  const a1 = ((n * 30 + 15) * Math.PI) / 180 - gap;
  const p = (r: number, a: number) => `${(C + r * Math.sin(a)).toFixed(2)} ${(C - r * Math.cos(a)).toFixed(2)}`;
  return `M${p(r0, a0)}L${p(r1, a0)}A${r1} ${r1} 0 0 1 ${p(r1, a1)}L${p(r0, a1)}A${r0} ${r0} 0 0 0 ${p(r0, a0)}Z`;
};

/** 카멜롯 휠. 칸이 안쪽부터 곡 수만큼 찬다. 누르면 키 휠에서 그 키와 섞기 좋은 곡을 본다 */
function KeyRing({ keys }: { keys: { camelot: string; count: number }[] }) {
  const [at, setAt] = useState<string>();
  const count = new Map(keys.map((k) => [k.camelot, k.count]));
  const max = Math.max(1, ...count.values());
  const pick = at ?? keys[0]?.camelot;
  const all = Array.from({ length: 12 }, (_, i) => i + 1).flatMap((n) => (['A', 'B'] as const).map((l) => ({ n, l, k: `${n}${l}` })));
  return (
    <>
      <svg className="ring" viewBox="0 0 320 320" role="group" aria-label="키마다 곡 수" onPointerLeave={() => setAt(undefined)}>
        {all.map(({ n, l, k }) => {
          const [r0, r1] = RINGS[l];
          const c = count.get(k) ?? 0;
          return (
            <a key={k} href={`#/keys?k=${k}`} aria-label={`${k} (${camelotToNoteName(k)}) ${c}곡`} onPointerEnter={() => setAt(k)} onFocus={() => setAt(k)} onBlur={() => setAt(undefined)}>
              <path className={`ring-track${pick === k ? ' on' : ''}`} d={sector(n, r0, r1)} />
              {c > 0 && <path d={sector(n, r0, r0 + (r1 - r0) * Math.max(0.06, c / max))} fill={`hsl(${keyHue(k)} 62% ${l === 'A' ? 56 : 66}%)`} />}
            </a>
          );
        })}
        {Array.from({ length: 12 }, (_, i) => {
          const a = ((i + 1) * 30 * Math.PI) / 180;
          return (
            <text key={i} x={C + 152 * Math.sin(a)} y={C - 152 * Math.cos(a)} className="ring-n">
              {i + 1}
            </text>
          );
        })}
        {pick && (
          <>
            <text x={C} y={C - 6} className="ring-c">
              {count.get(pick) ?? 0}곡
            </text>
            <text x={C} y={C + 14} className="ring-k">
              {pick} ({camelotToNoteName(pick)})
            </text>
          </>
        )}
      </svg>
      <Table rows={all.map(({ k }) => [`${k} (${camelotToNoteName(k)})`, count.get(k) ?? 0])} />
    </>
  );
}
