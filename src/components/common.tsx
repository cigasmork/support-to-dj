import type { ReactNode } from 'react';
import type { Track } from '../lib/library/types';
import { KeyChip } from './KeyChip';

/** 라이브러리가 없을 때 안내 + 넣기/예시 버튼 */
export function EmptyLibrary({ message = '라이브러리를 먼저 넣어 주세요.', onLoadSample }: { message?: ReactNode; onLoadSample: () => void }) {
  return (
    <div className="recs-empty">
      <b>{message}</b>
      <div>
        <a className="ghost" href="#/library">
          라이브러리 넣기
        </a>
        <button className="ghost" onClick={onLoadSample}>
          예시 라이브러리로 해보기
        </button>
      </div>
    </div>
  );
}

const fmtBpm = (b: number) => (Math.round(b * 10) / 10).toString();

/** 곡 한 줄: 키 칩, 제목·아티스트, BPM. 오른쪽에 덧붙일 내용을 children으로 받는다. */
export function TrackLine({ track: t, children, sub }: { track: Track; children?: ReactNode; sub?: ReactNode }) {
  return (
    <div className="tline">
      <KeyChip camelot={t.camelot} />
      <div className="tline-title">
        <b title={t.location}>
          {t.title}
          {t.mix && t.mix !== 'Original Mix' ? <span className="muted"> ({t.mix})</span> : null}
        </b>
        <span className="muted small">
          {t.artist || '아티스트 없음'}
          {sub ? <> · {sub}</> : null}
        </span>
      </div>
      <span className="tline-bpm num muted small">{t.bpm ? `${fmtBpm(t.bpm)}` : '–'}</span>
      {children}
    </div>
  );
}
