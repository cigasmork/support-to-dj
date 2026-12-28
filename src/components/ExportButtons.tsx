import { useState, type ReactNode } from 'react';
import type { Platform } from '../lib/library/types';
import { buildExport, downloadExport, FORMAT_LABEL, formatsFor, type ExportFile, type ExportFormat, type ExportJob } from '../lib/export/formats';

const VOL_KEY = 'traktor-mac-volume';

function readVolume(): string {
  try {
    return localStorage.getItem(VOL_KEY) || 'Macintosh HD';
  } catch {
    return 'Macintosh HD';
  }
}
function writeVolume(v: string) {
  try {
    localStorage.setItem(VOL_KEY, v);
  } catch {
    /* 저장 못 해도 이번 내보내기에는 쓴다 */
  }
}

/**
 * 내보내기 버튼 묶음. job은 누를 때 만든다(플레이리스트가 클 수 있어서).
 * 라이브러리 앱의 형식이 맨 앞에 온다.
 */
export function ExportButtons({
  job,
  platform,
  formats,
  label,
  disabled,
  big,
}: {
  job: () => ExportJob | undefined;
  /** 라이브러리 앱(그 형식을 맨 앞에) */
  platform: Platform;
  /** 쓸 형식(기본: 네 가지 모두) */
  formats?: ExportFormat[];
  label?: ReactNode;
  disabled?: boolean;
  /** 크게(Set builder 등) */
  big?: boolean;
}) {
  const [result, setResult] = useState<{ format: ExportFormat; file: ExportFile } | { error: string }>();
  const [volume, setVolume] = useState(readVolume);
  const order = formatsFor(platform, formats);

  const run = (format: ExportFormat, vol = volume) => {
    const j = job();
    if (!j) return;
    const file = buildExport(format, { ...j, macVolume: vol });
    if (!file.written) {
      setResult({ error: '파일 경로가 있는 곡이 없어서 내보낼 수 없어요.' });
      return;
    }
    downloadExport(file);
    setResult({ format, file });
  };

  return (
    <div className="xp">
      <div className="gig-actions">
        {label && <span className="muted small">{label}</span>}
        {order.map((f) => (
          <button key={f} className={big ? 'ghost' : 'ghost sm'} onClick={() => run(f)} disabled={disabled}>
            {FORMAT_LABEL[f]}
          </button>
        ))}
      </div>
      {order.includes('traktor') && <p className="muted small">Traktor NML은 가변 BPM 그리드의 위치별 BPM이 보존되지 않을 수 있습니다. 가져온 뒤 그리드를 확인하세요.</p>}
      {result &&
        ('error' in result ? (
          <p className="muted small xp-note">{result.error}</p>
        ) : (
          <div className="muted small xp-note">
            <p>
              <b>{result.file.fileName}</b> · {result.file.written}곡{result.file.skippedNoLocation ? ` (경로 없는 ${result.file.skippedNoLocation}곡 제외)` : ''}. {result.file.howTo}
            </p>
            {result.file.warn && <p className="xp-warn">{result.file.warn}</p>}
            {result.format === 'traktor' && <p className="xp-warn">가변 BPM 비트그리드는 위치별 BPM이 보존되지 않을 수 있습니다. Traktor에서 첫 박과 전체 그리드를 확인하세요.</p>}
            {result.format === 'traktor' && !!result.file.defaultVolume && (
              <p className="xp-vol">
                macOS 디스크 이름을 "{volume}"(으)로 썼어요({result.file.defaultVolume}곡). Traktor가 곡을 못 찾으면 디스크 이름을 고쳐 다시 받으세요:{' '}
                <input value={volume} onChange={(e) => setVolume(e.target.value)} aria-label="macOS 디스크 이름" />{' '}
                <button
                  className="ghost sm"
                  onClick={() => {
                    const v = volume.trim() || 'Macintosh HD';
                    writeVolume(v);
                    run('traktor', v);
                  }}
                >
                  다시 받기
                </button>
              </p>
            )}
          </div>
        ))}
    </div>
  );
}
