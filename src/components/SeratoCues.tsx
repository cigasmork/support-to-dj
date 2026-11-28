import { useEffect, useRef, useState } from 'react';
import { readSeratoFolder, type MergeSummary } from '../lib/library/serato-merge';
import type { ParsedLibrary } from '../lib/library/types';

const AUDIO = /\.(mp3|m4a|mp4|aac|flac|wav|wave|aif|aiff|ogg)$/i;

/** 음원 폴더의 Serato 태그에서 핫큐·루프·비트그리드를 읽어 라이브러리 곡에 채운다 */
export function SeratoCues({ library, onUpdate }: { library: ParsedLibrary; onUpdate: (lib: ParsedLibrary) => void }) {
  const dirRef = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<{ kind: 'idle' } | { kind: 'run'; done: number; total: number } | { kind: 'done'; s: MergeSummary } | { kind: 'error'; message: string }>({
    kind: 'idle',
  });
  const isSerato = library.platform === 'serato';
  const noCues = library.tracks.filter((t) => !t.cues.length).length;

  useEffect(() => {
    dirRef.current?.setAttribute('webkitdirectory', '');
  }, []);

  const run = async (list: FileList | null) => {
    const files = Array.from(list ?? [])
      .filter((f) => AUDIO.test(f.name))
      .map((f) => ({ path: (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name, file: f }));
    if (!files.length) return setState({ kind: 'error', message: '음원 파일을 찾지 못했어요.' });
    setState({ kind: 'run', done: 0, total: files.length });
    try {
      const { library: next, summary } = await readSeratoFolder(library, files, (done, total) => setState({ kind: 'run', done, total }));
      onUpdate(next);
      setState({ kind: 'done', s: summary });
    } catch (e) {
      setState({ kind: 'error', message: e instanceof Error ? e.message : String(e) });
    }
  };

  // Serato가 아니고 모든 곡에 큐가 있으면 굳이 보여 주지 않는다
  if (!isSerato && !noCues && state.kind === 'idle') return null;

  return (
    <section className={`sc-panel${isSerato ? ' main' : ''}`}>
      <div className="sc-text">
        <b>{isSerato ? 'Serato 핫큐·비트그리드는 음원 파일 안에 있어요' : '음원 파일의 Serato 큐 읽기'}</b>
        <span className="muted small">
          {isSerato
            ? `database V2에는 큐가 없어서 지금 ${noCues.toLocaleString()}곡이 큐 없음으로 보여요. 음악 폴더를 고르면 각 파일의 태그 부분만 읽어 핫큐·루프·비트그리드를 채워요(파일은 업로드하지 않아요).`
            : `큐가 없는 ${noCues.toLocaleString()}곡을 Serato에서 쓴 적이 있다면, 음악 폴더를 골라 Serato 태그의 큐를 채울 수 있어요. 이미 큐가 있는 곡은 그대로 둬요.`}
        </span>
      </div>
      <div className="sc-actions">
        <button className={isSerato ? 'btn-acc' : 'ghost sm'} onClick={() => dirRef.current?.click()} disabled={state.kind === 'run'}>
          음악 폴더 고르기
        </button>
        <input ref={dirRef} type="file" multiple hidden onChange={(e) => (run(e.target.files), (e.target.value = ''))} />
      </div>
      {state.kind === 'run' && (
        <p className="small muted sc-status">
          태그 읽는 중 {state.done.toLocaleString()} / {state.total.toLocaleString()}
        </p>
      )}
      {state.kind === 'done' && (
        <p className="small sc-status">
          파일 {state.s.files.toLocaleString()}개 중 {state.s.matched.toLocaleString()}개를 라이브러리 곡과 맞췄고, {state.s.withTags.toLocaleString()}곡에서 Serato 태그를 찾았어요 · 핫큐{' '}
          {state.s.hotcues.toLocaleString()}개, 루프 {state.s.loops.toLocaleString()}개, 비트그리드 {state.s.grids.toLocaleString()}곡을 채웠어요
          {state.s.kept ? ` · 이미 큐가 있던 ${state.s.kept}곡은 그대로` : ''}
          {state.s.unmatched.length ? ` · 라이브러리에 없는 파일 ${state.s.unmatched.length}개` : ''}. Gig check·오토 큐 비교·내보내기에 바로 쓰여요.
        </p>
      )}
      {state.kind === 'error' && <p className="status error">{state.message}</p>}
    </section>
  );
}
