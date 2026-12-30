import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { Track } from '../lib/library/types';
import { KeyChip } from './KeyChip';

const fmtBpm = (b: number) => (Math.round(b * 10) / 10).toString();

/**
 * 곡 검색 선택기(제목·아티스트·믹스·키). 재생 수가 많은 곡부터 8개.
 * `disabledReason`이 문자열을 돌려주는 곡은 보이되 고를 수 없다.
 */
export function TrackSearch({
  tracks,
  onPick,
  placeholder = '곡 찾기 (제목·아티스트)',
  disabledReason,
}: {
  tracks: Track[];
  onPick: (t: Track) => void;
  placeholder?: string;
  disabledReason?: (t: Track) => string | undefined;
}) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const listId = useId();

  const results = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return [];
    const words = s.split(/\s+/);
    const out: Track[] = [];
    for (const t of tracks) {
      const hay = `${t.title} ${t.artist} ${t.mix ?? ''} ${t.camelot ?? ''}`.toLowerCase();
      if (words.every((w) => hay.includes(w))) out.push(t);
    }
    return out.sort((a, b) => (b.playCount ?? 0) - (a.playCount ?? 0)).slice(0, 8);
  }, [q, tracks]);

  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  const choose = (t: Track) => {
    if (disabledReason?.(t)) return;
    onPick(t);
    setQ('');
    setOpen(false);
  };

  return (
    <div className="tsearch" ref={box}>
      <input
        className="search"
        placeholder={placeholder}
        aria-label={placeholder}
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
          setHi(0);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') setHi((h) => Math.min(results.length - 1, h + 1));
          else if (e.key === 'ArrowUp') setHi((h) => Math.max(0, h - 1));
          else if (e.key === 'Enter' && results[hi]) choose(results[hi]);
          else if (e.key === 'Escape') setOpen(false);
        }}
        role="combobox"
        aria-expanded={open && results.length > 0}
        aria-controls={listId}
      />
      {open && results.length > 0 && (
        <ul className="tsearch-list" id={listId} role="listbox">
          {results.map((t, i) => {
            const why = disabledReason?.(t);
            return (
              <li
                key={t.id}
                role="option"
                aria-selected={i === hi}
                aria-disabled={!!why}
                className={`${i === hi ? 'hi' : ''}${why ? ' dis' : ''}`}
                onMouseEnter={() => setHi(i)}
                onMouseDown={(e) => {
                  e.preventDefault();
                  choose(t);
                }}
              >
                <KeyChip camelot={t.camelot} />
                <span className="ts-title">
                  {t.title} <span className="muted">· {t.artist}</span>
                </span>
                <span className="muted small num">{why ?? (t.bpm ? fmtBpm(t.bpm) : '')}</span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
