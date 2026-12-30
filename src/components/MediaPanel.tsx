import { useEffect, useRef, useState } from 'react';
import { media } from '../lib/media/media';
import { useMedia } from './TrackWave';

const HIDE = 'crate-reader-hide-wave-tip';
const hidden = () => {
  try {
    return localStorage.getItem(HIDE) === '1';
  } catch {
    return false;
  }
};

/** 폴더 연결 버튼. 폴더 선택 창이 없는 브라우저(Safari·Firefox)에서는 파일 선택으로 대신한다 */
export function ConnectButton({ className = 'ghost sm', children }: { className?: string; children: React.ReactNode }) {
  const input = useRef<HTMLInputElement>(null);
  const m = useMedia();
  useEffect(() => input.current?.setAttribute('webkitdirectory', ''), []);
  return (
    <>
      <button
        className={className}
        disabled={m.scanning}
        onClick={async () => {
          if (!(await media.connect())) input.current?.click();
        }}
      >
        {m.scanning ? '폴더 읽는 중…' : children}
      </button>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          media.connectFiles([...(e.target.files ?? [])]);
          e.target.value = '';
        }}
      />
    </>
  );
}

/** 라이브러리 위쪽 안내: 파형을 보려면 음악 폴더를 연결해야 한다는 것, 연결 결과, 실패한 곡 */
export function MediaNotes() {
  const m = useMedia();
  const [hide, setHide] = useState(hidden);
  if (m.sample) return null;
  const failed = m.job?.failed ?? [];
  if (m.error)
    return (
      <p className="wave-note" role="alert">
        <span>{m.error}</span>
        <ConnectButton>다시 고르기</ConnectButton>
      </p>
    );
  if (m.folder && !m.folder.matched)
    return (
      <p className="wave-note" role="alert">
        <span>
          "{m.folder.name}" 폴더의 음원 {m.folder.files.toLocaleString()}개 중 이 라이브러리의 곡과 파일 이름이 같은 것이 없어요.
        </span>
        <ConnectButton>다른 폴더 고르기</ConnectButton>
      </p>
    );
  if (m.folder)
    return failed.length && !m.job?.running ? (
      <details className="notes">
        <summary>파형을 만들지 못한 곡 {failed.length.toLocaleString()}개</summary>
        {failed.slice(0, 50).map((f, i) => (
          <p key={i}>
            {f.title}: {f.reason}
          </p>
        ))}
        {failed.length > 50 && <p>그 밖에 {(failed.length - 50).toLocaleString()}개</p>}
      </details>
    ) : null;
  if (m.known)
    return (
      <p className="wave-note">
        <span>전에 연결한 "{m.known}" 폴더를 다시 허락하면 곡을 들을 수 있고, 남은 파형도 이어서 만들어요.</span>
        <ConnectButton>폴더 다시 연결</ConnectButton>
      </p>
    );
  if (hide) return null;
  return (
    <p className="wave-note">
      <span>음악 폴더를 연결하면 곡마다 파형이 보이고 바로 들을 수 있어요. 파일은 읽기만 하고 업로드하지 않아요.</span>
      <ConnectButton className="btn-acc sm">음악 폴더 연결</ConnectButton>
      <button
        className="link small"
        onClick={() => {
          setHide(true);
          try {
            localStorage.setItem(HIDE, '1');
          } catch {
            /* 이번에만 숨긴다 */
          }
        }}
      >
        숨기기
      </button>
    </p>
  );
}

/** 아래쪽 줄의 파형 진행 상황 */
export function MediaStatus() {
  const m = useMedia();
  if (m.sample) return <span>예시 파형(음원 없이 그린 그림)</span>;
  if (m.scanning) return <span role="status">폴더 읽는 중…</span>;
  if (m.job && (m.job.running || m.job.done < m.job.total))
    return (
      <span className="wave-job">
        <progress max={m.job.total} value={m.job.done} aria-label="파형 만들기" />
        파형 {m.job.done.toLocaleString()} / {m.job.total.toLocaleString()}
        <button className="link small" onClick={() => (m.job!.running ? media.stop() : media.resume())}>
          {m.job.running ? '멈추기' : '이어서 만들기'}
        </button>
      </span>
    );
  if (m.folder?.matched) return <span>음원 {m.folder.matched.toLocaleString()}곡 연결됨</span>;
  return null;
}
