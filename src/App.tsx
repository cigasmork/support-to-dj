import { Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { DropZone } from './components/DropZone';
import { IntroGuide, useIntroApp } from './components/IntroGuide';
import { SideNav, type Route } from './components/SideNav';
import { lazyView, preloadWhenIdle } from './lib/lazy-view';
import { parseInWorker } from './lib/library/client';
import { includeShortSaved, saveIncludeShort, type ParsedLibrary } from './lib/library/types';
import { media } from './lib/media/media';
import { clearLibrary, loadFixed, loadLibrary, restoreLibrary, saveFixed, saveLibrary, type SavedLibrary } from './lib/store/db';

type LibState =
  | { status: 'idle' }
  | { status: 'parsing'; names: string[] }
  | { status: 'error'; message: string }
  | {
      status: 'done';
      library: ParsedLibrary;
      names: string[];
      ms: number;
      /** 이 브라우저에 저장된 라이브러리인지(예시 라이브러리는 저장하지 않는다) */
      stored: boolean;
      /** 음원이 없는 예시 라이브러리인지 */
      sample?: boolean;
      savedAt?: string;
    };

function routeFromHash(): Route {
  if (location.hash.startsWith('#/folder')) return 'folder';
  if (location.hash.startsWith('#/convert')) return 'convert';
  if (location.hash.startsWith('#/keys')) return 'keys';
  if (location.hash.startsWith('#/gig')) return 'gig';
  if (location.hash.startsWith('#/set')) return 'set';
  if (location.hash.startsWith('#/match')) return 'match';
  if (location.hash.startsWith('#/crates')) return 'crates';
  if (location.hash.startsWith('#/tidy')) return 'tidy';
  if (location.hash.startsWith('#/audio')) return 'audio';
  return 'library';
}

// 화면마다 따로 받는다(첫 화면에 필요 없는 코드를 미루기)
const AudioView = lazyView(() => import('./components/AudioView').then((m) => m.AudioView));
const FolderView = lazyView(() => import('./components/FolderView').then((m) => m.FolderView));
const ConvertView = lazyView(() => import('./components/ConvertView').then((m) => m.ConvertView));
const CratesView = lazyView(() => import('./components/CratesView').then((m) => m.CratesView));
const GigCheckView = lazyView(() => import('./components/GigCheckView').then((m) => m.GigCheckView));
const KeyWheelView = lazyView(() => import('./components/KeyWheelView').then((m) => m.KeyWheelView));
const LibraryView = lazyView(() => import('./components/LibraryView').then((m) => m.LibraryView));
const MatchView = lazyView(() => import('./components/MatchView').then((m) => m.MatchView));
const SetBuilderView = lazyView(() => import('./components/SetBuilderView').then((m) => m.SetBuilderView));
const TidyView = lazyView(() => import('./components/TidyView').then((m) => m.TidyView));
const VIEWS = [LibraryView, KeyWheelView, GigCheckView, SetBuilderView, CratesView, MatchView, TidyView, AudioView, FolderView, ConvertView];

type Saved = { names: string[]; count: number } | undefined;

/** 방금 지운 라이브러리. 되돌릴 수 있게 이 탭의 메모리에만 둔다 */
interface Forgotten {
  lib: SavedLibrary;
  fixed: string[];
  /** 지울 때 그 라이브러리를 보고 있었는지(되돌리면 다시 띄운다) */
  wasOpen: boolean;
}

export default function App() {
  const [route, setRoute] = useState<Route>(routeFromHash);
  const [state, setState] = useState<LibState>({ status: 'idle' });
  // 이 브라우저에 저장된 라이브러리(다른 파일을 고르는 동안 다시 열 수 있게)
  const [saved, setSaved] = useState<Saved>();
  const [fixed, setFixed] = useState<ReadonlySet<string>>(new Set());
  const [forgotten, setForgotten] = useState<Forgotten>();
  // 라이브러리 화면에서 보고 있는 플레이리스트(null이면 전체). 왼쪽 메뉴에서도 고른다
  const [playlistId, setPlaylistId] = useState<string | null>(null);
  const [dropHint, setDropHint] = useState(false);
  const intro = useIntroApp();
  // 첫 화면을 그린 뒤 한가할 때 다른 화면 코드도 미리 받아 둔다(탭을 바꿀 때 기다리지 않게)
  useEffect(() => { preloadWhenIdle(VIEWS); }, []);

  // 새로고침해도 마지막 라이브러리가 남도록 저장소에서 불러온다(#sample이면 예시가 우선)
  useEffect(() => {
    let alive = true;
    (async () => {
      const lib = await loadLibrary();
      if (!alive || !lib) return;
      setSaved({ names: lib.names, count: lib.library.tracks.length });
      if (location.hash === '#sample') return;
      const f = await loadFixed();
      if (!alive) return;
      setFixed(new Set(f));
      setState((s) => (s.status === 'idle' ? { status: 'done', library: lib.library, names: lib.names, ms: lib.ms, stored: true, savedAt: lib.savedAt } : s));
    })();
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    const on = () => {
      setRoute(routeFromHash());
      setDropHint(false);
    };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);

  // 마지막으로 넣은 파일을 다시 읽는 방법(짧은 파일 포함 설정을 바꿨을 때). 새로 고친 뒤에는 없다
  const source = useRef<{ read: () => Promise<{ name: string; buffer: ArrayBuffer }[]>; persist: boolean } | undefined>(undefined);
  const [includeShort, setIncludeShort] = useState(includeShortSaved);

  const run = useCallback(async (inputs: { name: string; buffer: ArrayBuffer }[], persist = true, short = includeShortSaved()) => {
    const names = inputs.map((f) => f.name);
    setState({ status: 'parsing', names });
    setPlaylistId(null);
    try {
      const { library, ms } = await parseInWorker(inputs, { minDurationSec: short ? 0 : undefined });
      setFixed(new Set());
      // 새 라이브러리를 저장하면 지운 라이브러리로 덮어쓰지 않도록 되돌리기를 거둔다
      if (persist) setForgotten(undefined);
      const stored = persist && (await saveLibrary({ library, names, ms }));
      if (stored) setSaved({ names, count: library.tracks.length });
      setState({ status: 'done', library, names, ms, stored, sample: !persist });
    } catch (e) {
      setState({ status: 'error', message: e instanceof Error ? e.message : String(e) });
    }
  }, []);

  /** 같은 라이브러리를 보강(Serato 큐 채우기 등)한 결과로 바꾸고, 저장돼 있으면 다시 저장한다 */
  const updateLibrary = useCallback(
    async (library: ParsedLibrary) => {
      if (state.status !== 'done') return;
      setState({ ...state, library });
      if (state.stored) await saveLibrary({ library, names: state.names, ms: state.ms }, { keepFixed: true });
    },
    [state],
  );

  const onFiles = useCallback(
    async (files: File[]) => {
      if (!files.length) return;
      const read = () => Promise.all(files.map(async (f) => ({ name: f.name, buffer: await f.arrayBuffer() })));
      source.current = { read, persist: true };
      run(await read());
    },
    [run],
  );

  const onSample = useCallback(async () => {
    const { sampleRekordboxXml } = await import('./lib/library/sample');
    const read = async () => [{ name: '예시 라이브러리 (Rekordbox)', buffer: new TextEncoder().encode(sampleRekordboxXml()).buffer as ArrayBuffer }];
    source.current = { read, persist: false };
    run(await read(), false);
  }, [run]);

  /** 짧은 파일 포함 설정을 바꾸고, 넣었던 파일이 있으면 다시 읽는다. 없으면(새로 고친 뒤) false */
  const toggleShort = useCallback(async (on: boolean) => {
    saveIncludeShort(on);
    setIncludeShort(on);
    if (!source.current) return false;
    run(await source.current.read(), source.current.persist, on);
    return true;
  }, [run]);

  // 주소가 #sample 이면 바로 예시 라이브러리를 띄운다(데모·확인용).
  useEffect(() => {
    if (location.hash === '#sample') onSample();
  }, [onSample]);

  // 어느 화면에서든 떨어뜨린 파일을 브라우저가 열어 버리지 않게 막는다. 라이브러리 화면은 그 파일을 읽고,
  // 변환·오디오 화면은 자기 처리기가 받고, 나머지는 어디에 놓아야 하는지 알려 준다.
  useEffect(() => {
    const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');
    const over = (e: DragEvent) => {
      if (hasFiles(e)) e.preventDefault();
    };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      if (route === 'library') onFiles([...(e.dataTransfer?.files ?? [])]);
      else if (route !== 'convert' && route !== 'audio') setDropHint(true);
    };
    window.addEventListener('dragover', over);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragover', over);
      window.removeEventListener('drop', drop);
    };
  }, [onFiles, route]);

  const library = state.status === 'done' ? state.library : undefined;

  const sample = state.status === 'done' && !!state.sample;
  useEffect(() => media.setLibrary(library, sample), [library, sample]);

  const reopenSaved = useCallback(async () => {
    const lib = await loadLibrary();
    if (!lib) return setSaved(undefined);
    setPlaylistId(null);
    setFixed(new Set(await loadFixed()));
    setState({ status: 'done', library: lib.library, names: lib.names, ms: lib.ms, stored: true, savedAt: lib.savedAt });
  }, []);

  const forget = useCallback(async () => {
    const lib = await loadLibrary();
    const marks = await loadFixed();
    await clearLibrary();
    media.disconnect();
    setForgotten(lib && { lib, fixed: marks, wasOpen: state.status === 'done' });
    setSaved(undefined);
    setFixed(new Set());
    setPlaylistId(null);
    setState({ status: 'idle' });
  }, [state.status]);

  const undoForget = useCallback(async () => {
    if (!forgotten) return;
    const { lib, fixed: marks, wasOpen } = forgotten;
    setForgotten(undefined);
    const stored = await restoreLibrary(lib, marks);
    if (stored) setSaved({ names: lib.names, count: lib.library.tracks.length });
    // 저장이 막혔으면 화면에라도 되살린다
    if (!wasOpen && stored) return;
    setFixed(new Set(marks));
    setState({ status: 'done', library: lib.library, names: lib.names, ms: lib.ms, stored, savedAt: stored ? lib.savedAt : undefined });
  }, [forgotten]);

  // 저장된 라이브러리를 보고 있을 때만 "고쳤음" 표시를 저장한다(예시 라이브러리는 화면에서만)
  const storedRef = useRef(false);
  storedRef.current = state.status === 'done' && state.stored;
  const updateFixed = useCallback((fn: (s: Set<string>) => void) => {
    setFixed((prev) => {
      const next = new Set(prev);
      fn(next);
      if (storedRef.current) saveFixed([...next]);
      return next;
    });
  }, []);
  const toggleFixed = useCallback((k: string) => updateFixed((s) => (s.has(k) ? s.delete(k) : s.add(k))), [updateFixed]);
  const clearFixed = useCallback((keys: string[]) => updateFixed((s) => keys.forEach((k) => s.delete(k))), [updateFixed]);

  // 화면을 옮기면 맨 위부터 보여 준다(새로 고침 때는 브라우저가 기억한 위치를 그대로 둔다)
  const shownRoute = useRef(route);
  useLayoutEffect(() => {
    if (shownRoute.current === route) return;
    shownRoute.current = route;
    window.scrollTo(0, 0);
  }, [route]);

  return (
    <div className="app">
      <SideNav route={route} trackCount={library?.tracks.length} playlists={library?.playlists} playlistId={playlistId} onPlaylist={setPlaylistId} />

      <div className={`page${route === 'library' && library ? ' wide' : ''}`}>
      <Suspense fallback={<main className="intro"><p className="muted" role="status">화면을 불러오는 중…</p></main>}>
      {route === 'folder' ? (
        <FolderView library={library} />
      ) : route === 'audio' ? (
        <AudioView library={library} />
      ) : route === 'convert' ? (
        <ConvertView library={library} />
      ) : route === 'keys' ? (
        <KeyWheelView library={library} onLoadSample={onSample} />
      ) : route === 'tidy' ? (
        <TidyView library={library} onLoadSample={onSample} />
      ) : route === 'crates' ? (
        <CratesView library={library} onLoadSample={onSample} />
      ) : route === 'match' ? (
        <MatchView library={library} onLoadSample={onSample} />
      ) : route === 'set' ? (
        <SetBuilderView library={library} onLoadSample={onSample} />
      ) : route === 'gig' ? (
        <GigCheckView library={library} onLoadSample={onSample} fixed={fixed} onToggleFixed={toggleFixed} onClearFixed={clearFixed} />
      ) : state.status === 'done' ? (
        <LibraryView
          library={state.library}
          fileNames={state.names}
          ms={state.ms}
          savedAt={state.savedAt}
          stored={state.stored}
          playlistId={playlistId}
          onPlaylist={setPlaylistId}
          onReset={() => {
            setPlaylistId(null);
            setState({ status: 'idle' });
          }}
          onForget={forget}
          onUpdate={updateLibrary}
          includeShort={includeShort}
          onToggleShort={toggleShort}
        />
      ) : (
        <main className="intro">
          <h1>DJ 라이브러리를 넣어 보세요</h1>
          <p className="lede">
            Rekordbox · Traktor · VirtualDJ · Serato · Apple Music 라이브러리 파일에서 BPM, 키, 큐 포인트, 플레이리스트를 한 번에 읽어요.
          </p>
          {saved && state.status !== 'parsing' && (
            <div className="saved-row">
              <button className="ghost" onClick={reopenSaved}>
                저장된 라이브러리 다시 열기 · {saved.count.toLocaleString()}곡 ({saved.names.join(', ')})
              </button>
              <button className="link" onClick={forget}>
                지우기
              </button>
            </div>
          )}
          <IntroGuide app={intro.app} onPick={intro.pick} />
          <DropZone onFiles={onFiles} busy={state.status === 'parsing'} files={intro.file} />
          {state.status === 'parsing' && <p className="status">읽는 중… {state.names.join(', ')}</p>}
          {state.status === 'error' && (
            <p className="status error" role="alert">
              {state.message}
            </p>
          )}
          <button className="ghost" onClick={onSample} disabled={state.status === 'parsing'}>
            파일이 없으면 예시 라이브러리로 보기 →
          </button>
        </main>
      )}
      </Suspense>
      <footer className="foot">업로드 없음 · 파일은 이 브라우저 안에서만 처리해요.</footer>
      </div>

      <div className="toasts" role="status">
        {forgotten && (
          <div className="toast">
            <span>저장된 라이브러리 {forgotten.lib.library.tracks.length.toLocaleString()}곡을 지웠어요.</span>
            <button className="link" onClick={undoForget}>
              되돌리기
            </button>
            <button className="toast-x" onClick={() => setForgotten(undefined)} aria-label="알림 닫기">
              ✕
            </button>
          </div>
        )}
        {dropHint && (
          <div className="toast">
            <span>
              이 화면은 끌어다 놓은 파일을 받지 않아요. 라이브러리 파일은 <a className="link" href="#/library">라이브러리 화면</a>에, 음원은{' '}
              <a className="link" href="#/audio">오디오 분석</a>에 놓아 주세요.
            </span>
            <button className="toast-x" onClick={() => setDropHint(false)} aria-label="알림 닫기">
              ✕
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
