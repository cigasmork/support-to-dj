/**
 * 화면별로 나눠 받기. 첫 화면에는 꼭 필요한 코드만 받고, 나머지 화면은 처음 열 때(또는 한가할 때 미리) 받는다.
 * 새로 배포하면 옛 조각 파일이 사라져 받기가 실패할 수 있다. 그때는 한 번만 새로 고쳐 새 파일을 받는다.
 */
import { lazy, type ComponentType } from 'react';

const RELOADED = 'crate-reader-chunk-reload';

export function lazyView<P extends object>(load: () => Promise<ComponentType<P>>) {
  let pending: Promise<{ default: ComponentType<P> }> | undefined;
  const get = () => (pending ??= load().then(
    (c) => { sessionStorage.removeItem(RELOADED); return { default: c }; },
    (e) => {
      pending = undefined;
      if (!sessionStorage.getItem(RELOADED)) { sessionStorage.setItem(RELOADED, '1'); location.reload(); return new Promise<never>(() => undefined); }
      throw e;
    },
  ));
  return Object.assign(lazy(get), { preload: () => { get().catch(() => undefined); } });
}

/** 브라우저가 한가할 때 미리 받아 둔다(데이터 절약 모드면 하지 않는다) */
export function preloadWhenIdle(views: { preload: () => void }[]) {
  const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  if (conn?.saveData) return;
  const idle = (cb: () => void) => ('requestIdleCallback' in window ? window.requestIdleCallback(cb, { timeout: 5000 }) : setTimeout(cb, 2000));
  idle(() => views.forEach((v, i) => setTimeout(v.preload, i * 150)));
}
