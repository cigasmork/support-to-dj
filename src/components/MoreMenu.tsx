import { useEffect, useRef, type ReactNode } from 'react';

/** 버튼을 누르면 펼쳐지는 메뉴. 항목을 고르거나, 바깥을 누르거나, Esc로 닫힌다. */
export function MoreMenu({ children, label = '더보기', className = 'ghost' }: { children: ReactNode; label?: string; className?: string }) {
  const ref = useRef<HTMLDetailsElement>(null);
  const items = useRef<HTMLDivElement>(null);

  // 펼칠 때 화면 밖으로 나가면 왼쪽으로 밀거나 위로 연다
  const place = () => {
    const el = items.current;
    if (!el || !ref.current?.open) return;
    el.style.transform = '';
    el.classList.remove('up');
    const r = el.getBoundingClientRect();
    const over = r.right - (document.documentElement.clientWidth - 12);
    if (over > 0) el.style.transform = `translateX(${-over}px)`;
    if (r.bottom > window.innerHeight - 8 && ref.current.getBoundingClientRect().top > r.height + 16) el.classList.add('up');
  };

  useEffect(() => {
    const close = (e: PointerEvent) => {
      if (ref.current?.open && !ref.current.contains(e.target as Node)) ref.current.open = false;
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, []);

  return (
    <details
      ref={ref}
      className="more"
      onToggle={place}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || !ref.current?.open) return;
        ref.current.open = false;
        ref.current.querySelector('summary')?.focus();
      }}
    >
      <summary className={className}>{label} ▾</summary>
      <div
        ref={items}
        className="more-items"
        onClick={(e) => {
          if (ref.current && (e.target as HTMLElement).closest('button')) ref.current.open = false;
        }}
      >
        {children}
      </div>
    </details>
  );
}
