import { useEffect, useRef, useState } from 'react';
import type { Track } from '../library/types';
import type { SetResult } from './build';
import type { SetWorkerRequest, SetWorkerResponse, WireOptions } from './worker';

type State = { status: 'idle' } | { status: 'building'; previous?: SetResult } | { status: 'done'; result: SetResult } | { status: 'error'; message: string };

/**
 * 옵션이 바뀔 때마다 워커에서 셋을 다시 만든다. 늦게 도착한 이전 결과는 버린다.
 * 옵션은 JSON 문자열로 비교해서, 내용이 같으면 다시 만들지 않는다.
 */
export function useSetBuild(tracks: Track[] | undefined, opts: WireOptions | undefined): State {
  const worker = useRef<Worker | null>(null);
  const version = useRef(0);
  const reqId = useRef(0);
  const byId = useRef(new Map<string, Track>());
  const [state, setState] = useState<State>({ status: 'idle' });

  useEffect(() => {
    const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    worker.current = w;
    return () => {
      w.terminate();
      worker.current = null;
    };
  }, []);

  // 라이브러리가 바뀌면 워커에 한 번 보낸다
  useEffect(() => {
    const w = worker.current;
    if (!w || !tracks) return;
    version.current++;
    byId.current = new Map(tracks.map((t) => [t.id, t]));
    w.postMessage({ type: 'init', version: version.current, tracks } satisfies SetWorkerRequest);
  }, [tracks]);

  const key = opts ? JSON.stringify(opts) : '';
  useEffect(() => {
    const w = worker.current;
    if (!w || !tracks || !opts) {
      setState({ status: 'idle' });
      return;
    }
    const id = ++reqId.current;
    setState((s) => ({ status: 'building', previous: s.status === 'done' ? s.result : s.status === 'building' ? s.previous : undefined }));
    const onMsg = (e: MessageEvent<SetWorkerResponse>) => {
      if (e.data.id !== id || id !== reqId.current) return;
      if (e.data.type === 'error') {
        setState({ status: 'error', message: e.data.message });
        return;
      }
      const r = e.data.result;
      const slots = r.slots.flatMap(({ trackId, ...rest }) => {
        const track = byId.current.get(trackId);
        return track ? [{ ...rest, track }] : [];
      });
      setState({ status: 'done', result: { ...r, slots } });
    };
    w.addEventListener('message', onMsg);
    w.postMessage({ type: 'build', id, version: version.current, opts } satisfies SetWorkerRequest);
    return () => w.removeEventListener('message', onMsg);
    // key가 opts의 내용을 대표한다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tracks, key]);

  return state;
}
