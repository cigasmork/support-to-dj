import { useRef, useState } from 'react';

export function DropZone({
  onFiles,
  busy,
  files = '.xml · .nml · database V2 · .crate (여러 개 동시에 가능)',
}: {
  onFiles: (files: File[]) => void;
  busy: boolean;
  /** 넣을 파일 이름(앱을 고르면 그 앱의 파일만) */
  files?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [hover, setHover] = useState(false);

  return (
    <div
      className={`drop${hover ? ' hover' : ''}${busy ? ' busy' : ''}`}
      role="button"
      tabIndex={0}
      onClick={() => input.current?.click()}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') input.current?.click();
      }}
      onDragEnter={() => setHover(true)}
      onDragLeave={() => setHover(false)}
      onDrop={() => setHover(false)}
    >
      <div className="drop-rings" aria-hidden>
        <span />
        <span />
        <span />
      </div>
      <strong>{busy ? '읽는 중…' : '여기에 끌어다 놓거나 눌러서 고르기'}</strong>
      <small>{files}</small>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          onFiles([...(e.target.files ?? [])]);
          e.target.value = '';
        }}
      />
    </div>
  );
}
