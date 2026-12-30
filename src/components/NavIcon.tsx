const PATHS = {
  library: 'M5 4v16M10 4v16M15 4.5l4 15',
  crates: 'M4 8h16v11H4zM4 8l3-4h10l3 4M9 12h6',
  match: 'M4 7h9M4 12h7M4 17h5M14 16l3 3 4-6',
  gig: 'M9 11l2 2 4-4M5 4h14v16H5z',
  set: 'M4 18c4 0 5-11 9-11s4 5 7 5M4 21h16',
  keys: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6M12 3v6M20 16l-5-2.5M4 16l5-2.5',
  tidy: 'M4 5h9l7 7-7 7-9-9zM8 9h.01',
  folder: 'M3 6h6l2 2h10v11H3z',
  audio: 'M4 10v4M8 6v12M12 9v6M16 4v16M20 10v4',
  convert: 'M4 8h13l-3-3M20 16H7l3 3',
  list: 'M4 6h16M4 12h16M4 18h16',
};

/** 메뉴 앞에 붙는 선 그림. 옆에 늘 이름이 있어서 스크린 리더에는 숨긴다. */
export function NavIcon({ name }: { name: keyof typeof PATHS }) {
  return (
    <svg className="nav-icon" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}
