import { useEffect, useRef, type ReactNode } from 'react';

/** 자주 쓰지 않거나 조심해야 하는 동작을 모아 두는 "더보기" 메뉴. 바깥을 누르거나 Esc로 닫힌다. */
export function MoreMenu({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);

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
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || !ref.current?.open) return;
        ref.current.open = false;
        ref.current.querySelector('summary')?.focus();
      }}
    >
      <summary className="ghost">더보기 ▾</summary>
      <div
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
