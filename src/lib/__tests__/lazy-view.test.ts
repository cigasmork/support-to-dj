import { afterEach, describe, expect, it, vi } from 'vitest';

const store = new Map<string, string>();
const reload = vi.fn();
vi.stubGlobal('sessionStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) });
vi.stubGlobal('location', { reload });

const { lazyView } = await import('../lazy-view');
const flush = () => new Promise((r) => setTimeout(r, 0));

afterEach(() => { store.clear(); reload.mockClear(); });

describe('lazyView', () => {
  it('받기에 실패하면(새 배포로 옛 파일이 사라짐) 한 번만 새로 고친다', async () => {
    const v = lazyView(() => Promise.reject(new Error('Failed to fetch dynamically imported module')));
    v.preload(); await flush();
    expect(reload).toHaveBeenCalledTimes(1);
    // 새로 고친 뒤에도 실패하면 더 새로 고치지 않는다(무한 새로 고침 방지)
    const again = lazyView(() => Promise.reject(new Error('x')));
    again.preload(); await flush();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('받으면 표시를 지우고, 같은 화면은 한 번만 받는다', async () => {
    store.set('crate-reader-chunk-reload', '1');
    const load = vi.fn(async () => () => null);
    const v = lazyView(load);
    v.preload(); v.preload(); await flush();
    expect(load).toHaveBeenCalledTimes(1);
    expect(store.has('crate-reader-chunk-reload')).toBe(false);
  });
});
