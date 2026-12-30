import { useEffect, useRef, useState } from 'react';
import type { Playlist } from '../lib/library/types';
import { NavIcon } from './NavIcon';

export type Route = 'library' | 'keys' | 'gig' | 'set' | 'crates' | 'match' | 'tidy' | 'audio' | 'convert' | 'folder';

const GROUPS: { title: string; items: [Route, string][] }[] = [
  { title: '내 음악', items: [['library', '라이브러리'], ['crates', '크레이트'], ['match', '목록 매칭']] },
  { title: '공연 준비', items: [['gig', '공연 점검'], ['set', '셋 만들기'], ['keys', '키 휠']] },
  { title: '파일 관리', items: [['tidy', '태그 정리'], ['folder', '폴더'], ['audio', '오디오 분석'], ['convert', 'FLAC 변환']] },
];

/** 묶음 메뉴. 넓은 화면에서는 왼쪽에 늘 보이고, 좁은 화면에서는 "메뉴" 버튼으로 펼친다. */
export function SideNav({
  route,
  trackCount,
  playlists = [],
  playlistId,
  onPlaylist,
}: {
  route: Route;
  /** 읽어 둔 라이브러리의 곡 수. 라이브러리가 없으면 플레이리스트 묶음을 숨긴다 */
  trackCount?: number;
  playlists?: Playlist[];
  /** 라이브러리 화면에서 보고 있는 플레이리스트. null이면 전체 컬렉션 */
  playlistId: string | null;
  onPlaylist: (id: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', key);
    };
  }, [open]);

  const pick = (id: string | null) => () => {
    onPlaylist(id);
    setOpen(false);
  };
  const hasLibrary = trackCount !== undefined;
  // 라이브러리를 보는 중이면 "라이브러리" 대신 지금 고른 플레이리스트 한 곳만 표시한다
  const current = (id: string | null) => route === 'library' && playlistId === id;

  return (
    <header className="side" ref={root}>
      <a className="brand" href="#/library" onClick={() => setOpen(false)}>
        <span className="brand-dot" aria-hidden />
        crate reader
      </a>
      <button ref={button} className="ghost side-toggle" aria-expanded={open} aria-controls="side-nav" onClick={() => setOpen((v) => !v)}>
        {open ? '닫기 ✕' : '메뉴 ☰'}
      </button>
      <nav id="side-nav" className={`side-nav${open ? ' open' : ''}`} aria-label="화면">
        {GROUPS.map((g, i) => (
          <div key={g.title} className="side-group" role="group" aria-labelledby={`side-g${i}`}>
            <span className="side-title" id={`side-g${i}`}>
              {g.title}
            </span>
            {g.items.map(([r, label]) => {
              const on = r === route && !(r === 'library' && hasLibrary);
              return (
                <a key={r} href={`#/${r}`} className={on ? 'on' : ''} aria-current={on ? 'page' : undefined} onClick={() => setOpen(false)}>
                  <NavIcon name={r} />
                  {label}
                </a>
              );
            })}
          </div>
        ))}
        {hasLibrary && (
          <div className="side-group" role="group" aria-labelledby="side-pl">
            <span className="side-title" id="side-pl">
              플레이리스트
            </span>
            <a href="#/library" className={current(null) ? 'on' : ''} aria-current={current(null) ? 'page' : undefined} onClick={pick(null)}>
              <NavIcon name="library" />
              <span className="side-name">전체 컬렉션</span>
              <span className="side-count">{trackCount.toLocaleString()}</span>
            </a>
            {playlists.map((p) => (
              <a
                key={p.id}
                href="#/library"
                className={current(p.id) ? 'on' : ''}
                aria-current={current(p.id) ? 'page' : undefined}
                title={[...p.path, p.name].join(' / ')}
                onClick={pick(p.id)}
              >
                <NavIcon name="list" />
                <span className="side-name">
                  {p.path.length > 0 && <span className="side-path">{p.path.join(' / ')} / </span>}
                  {p.name}
                </span>
                <span className="side-count">{p.trackIds.length.toLocaleString()}</span>
              </a>
            ))}
          </div>
        )}
      </nav>
      <p className="side-foot">업로드 없음 · 파일은 이 브라우저 안에서만 처리해요.</p>
    </header>
  );
}
