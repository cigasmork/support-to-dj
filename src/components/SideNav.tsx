import { useEffect, useRef, useState } from 'react';

export type Route = 'library' | 'keys' | 'gig' | 'set' | 'crates' | 'match' | 'tidy' | 'audio' | 'convert' | 'folder';

const GROUPS: { title: string; items: [Route, string][] }[] = [
  { title: '내 음악', items: [['library', '라이브러리'], ['crates', '크레이트'], ['match', '목록 매칭']] },
  { title: '공연 준비', items: [['gig', '공연 점검'], ['set', '셋 만들기'], ['keys', '키 휠']] },
  { title: '파일 관리', items: [['tidy', '태그 정리'], ['folder', '폴더'], ['audio', '오디오 분석'], ['convert', 'FLAC 변환']] },
];

/** 묶음 메뉴. 넓은 화면에서는 왼쪽에 늘 보이고, 좁은 화면에서는 "메뉴" 버튼으로 펼친다. */
export function SideNav({ route, trackCount }: { route: Route; trackCount?: number }) {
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
            {g.items.map(([r, label]) => (
              <a key={r} href={`#/${r}`} className={r === route ? 'on' : ''} aria-current={r === route ? 'page' : undefined} onClick={() => setOpen(false)}>
                {label}
                {r === 'library' && trackCount !== undefined && <span className="side-count num">{trackCount.toLocaleString()}</span>}
              </a>
            ))}
          </div>
        ))}
      </nav>
    </header>
  );
}
