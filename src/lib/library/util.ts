import type { ResolvedOptions, SkipCounts } from './types';

/** 숫자 문자열 → number. 비었거나 숫자가 아니면 undefined. 소수점 쉼표("124,00")도 허용. */
export function toNum(v: string | number | undefined | null): number | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
  let s = v.trim();
  if (!s) return undefined;
  if (s.includes(',') && !s.includes('.')) s = s.replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) ? n : undefined;
}

export function toInt(v: string | number | undefined | null): number | undefined {
  const n = toNum(v);
  return n === undefined ? undefined : Math.trunc(n);
}

export function positive(n: number | undefined): number | undefined {
  return n !== undefined && n > 0 ? n : undefined;
}

export function round2(n: number | undefined): number | undefined {
  return n === undefined ? undefined : Math.round(n * 100) / 100;
}

/** 앞뒤 공백을 지운 문자열. 비면 undefined. */
export function str(v: unknown): string | undefined {
  if (v === undefined || v === null) return undefined;
  const s = String(v).trim();
  return s ? s : undefined;
}

/** 잘못된 %인코딩이 섞여 있어도 가능한 부분은 디코딩한다. */
export function safeDecodeURI(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s.replace(/(?:%[0-9A-Fa-f]{2})+/g, (run) => {
      try {
        return decodeURIComponent(run);
      } catch {
        return run;
      }
    });
  }
}

/**
 * file:// URL을 파일 경로로 바꾼다.
 * "file://localhost/Users/a/b.mp3" → "/Users/a/b.mp3"
 * "file://localhost/C:/Music/b.mp3" → "C:/Music/b.mp3"
 */
export function fileUrlToPath(url: string | undefined): string | undefined {
  const u = str(url);
  if (!u) return undefined;
  let s = u.replace(/^file:\/\/(localhost)?/i, '');
  s = safeDecodeURI(s);
  if (/^\/[A-Za-z]:[\\/]/.test(s)) s = s.slice(1);
  return s || undefined;
}

export function baseName(path: string | undefined): string | undefined {
  if (!path) return undefined;
  const seg = path.split(/[\\/]/).pop();
  return seg || undefined;
}

/** 경로의 파일 이름에서 확장자를 뺀 것. 제목이 비어 있을 때 쓴다. */
export function titleFromPath(path: string | undefined): string | undefined {
  const b = baseName(path);
  return b ? str(b.replace(/\.[A-Za-z0-9]{1,5}$/, '')) : undefined;
}

export function extOf(path: string | undefined): string | undefined {
  const b = baseName(path);
  const m = b ? /\.([A-Za-z0-9]{1,5})$/.exec(b) : null;
  return m ? m[1].toLowerCase() : undefined;
}

/** 확장자를 우선 쓰고, 없으면 앱의 "Kind" 설명에서 추정한다. */
export function fileTypeOf(path: string | undefined, kind?: string): string | undefined {
  const e = extOf(path);
  if (e) return e === 'aif' ? 'aiff' : e;
  const k = (kind ?? '').toLowerCase();
  if (!k) return undefined;
  if (k.includes('mp3') || k.includes('mpeg audio')) return 'mp3';
  if (k.includes('wav')) return 'wav';
  if (k.includes('aif')) return 'aiff';
  if (k.includes('flac')) return 'flac';
  if (k.includes('lossless') || k.includes('alac')) return 'm4a';
  if (k.includes('aac') || k.includes('m4a') || k.includes('mpeg-4')) return 'm4a';
  if (k.includes('ogg')) return 'ogg';
  return undefined;
}

export const VIDEO_EXT = new Set(['mp4', 'm4v', 'mov', 'avi', 'mkv', 'webm', 'flv', 'wmv', 'mpg', 'mpeg', 'vob']);

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** "2023-01-05", "2023/1/5", "2023-01-05T10:00:00Z" → "2023-01-05" */
export function isoDate(s: string | undefined): string | undefined {
  const v = str(s);
  if (!v) return undefined;
  const m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/.exec(v);
  if (!m) return undefined;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (y < 1900 || mo < 1 || mo > 12 || d < 1 || d > 31) return undefined;
  return `${y}-${pad2(mo)}-${pad2(d)}`;
}

/** 유닉스 시간(초) → "YYYY-MM-DD" (UTC). */
export function isoFromUnix(sec: number | undefined): string | undefined {
  if (sec === undefined || !(sec > 0)) return undefined;
  const d = new Date(sec * 1000);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString().slice(0, 10);
}

/** "2019", "2019/1/1", 2019 → 2019. 말이 안 되는 값은 버린다. */
export function yearOf(v: string | number | undefined): number | undefined {
  if (v === undefined) return undefined;
  const m = /^\s*(\d{4})/.exec(String(v));
  if (!m) return undefined;
  const y = Number(m[1]);
  return y >= 1900 && y <= 2100 ? y : undefined;
}

/** 0~255 별점(Rekordbox·Traktor, 별 하나 = 51) → 0~5. 0이면 평가 없음. */
export function ratingFrom255(v: number | undefined): number | undefined {
  if (v === undefined || v <= 0) return undefined;
  return Math.min(5, Math.max(1, Math.round(v / 51)));
}

export function rgbHex(r: number | undefined, g: number | undefined, b: number | undefined): string | undefined {
  if (r === undefined || g === undefined || b === undefined) return undefined;
  const h = (x: number) => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}`;
}

/** "05:32.10", "1:02:03" → 초 */
export function parseClock(s: string | undefined): number | undefined {
  const v = str(s);
  if (!v) return undefined;
  const parts = v.split(':').map((p) => Number(p));
  if (parts.some((p) => !Number.isFinite(p))) return undefined;
  let sec = 0;
  for (const p of parts) sec = sec * 60 + p;
  return sec > 0 ? Math.round(sec * 100) / 100 : undefined;
}

export function newSkipCounts(): SkipCounts {
  return { tooShort: 0, builtIn: 0, nonMusic: 0, notLocal: 0 };
}

export function isTooShort(durationSec: number | undefined, opts: ResolvedOptions): boolean {
  return opts.minDurationSec > 0 && durationSec !== undefined && durationSec > 0 && durationSec < opts.minDurationSec;
}

/** 원하는 ID가 겹치면 "#2", "#3"을 붙여 유일하게 만든다. 없으면 인덱스로 만든다. */
export function idAllocator(): (preferred: string | undefined, index: number) => string {
  const used = new Set<string>();
  return (preferred, index) => {
    const base = str(preferred) ?? `t${index}`;
    let id = base;
    let k = 2;
    while (used.has(id)) id = `${base}#${k++}`;
    used.add(id);
    return id;
  };
}
