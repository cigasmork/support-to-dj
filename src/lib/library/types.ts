/** DJ 앱 종류. */
export type Platform = 'rekordbox' | 'traktor' | 'virtualdj' | 'apple' | 'serato';

export const PLATFORM_LABEL: Record<Platform, string> = {
  rekordbox: 'Rekordbox',
  traktor: 'Traktor',
  virtualdj: 'VirtualDJ',
  apple: 'Apple Music',
  serato: 'Serato',
};

export type CueType = 'cue' | 'loop' | 'fade-in' | 'fade-out' | 'load';

/** 큐 포인트 하나. 시간 단위는 모두 초. */
export interface Cue {
  type: CueType;
  /** 0부터 시작하는 핫큐 슬롯(A=0). 메모리 큐면 null. */
  hotcue: number | null;
  startSec: number;
  endSec?: number;
  name?: string;
  /** #rrggbb */
  color?: string;
}

/** 비트그리드 앵커. 템포가 바뀌는 지점마다 하나씩. */
export interface BeatgridMarker {
  startSec: number;
  bpm: number;
  /** 이 마커가 마디의 몇 번째 박인지(1~4). 모르면 생략. */
  beatInBar?: number;
}

/** 모든 DJ 앱 포맷을 하나로 통일한 트랙 모델. 모르는 값은 undefined. */
export interface Track {
  /** 라이브러리 안에서 유일한 ID. 플레이리스트가 이 값을 참조한다. */
  id: string;
  title: string;
  artist: string;
  album?: string;
  genre?: string;
  label?: string;
  remixer?: string;
  mix?: string;
  composer?: string;
  grouping?: string;
  comment?: string;

  bpm?: number;
  /** 원본 앱에 적혀 있던 키 문자열 그대로. */
  keyRaw?: string;
  /** Camelot 표기(1A~12B)로 정규화한 키. */
  camelot?: string;
  /** 코멘트에 태그된 에너지(1~10, 예: Mixed In Key의 "8A - Energy 6"). */
  energy?: number;

  durationSec?: number;
  bitrateKbps?: number;
  sampleRateHz?: number;
  fileSizeBytes?: number;
  /** 소문자 확장자(mp3, wav, flac, aiff, m4a…). */
  fileType?: string;

  year?: number;
  /** YYYY-MM-DD */
  dateAdded?: string;
  /** YYYY-MM-DD */
  lastPlayed?: string;
  playCount?: number;
  /** 0~5 별점. 평가 안 했으면 undefined. */
  rating?: number;

  /** 파일 경로(디코딩 완료). */
  location?: string;
  /** Traktor가 기록한 볼륨 이름(macOS 디스크 이름 등). Traktor NML로 다시 쓸 때 쓴다. */
  volume?: string;
  cues: Cue[];
  beatgrid: BeatgridMarker[];
}

export interface Playlist {
  id: string;
  name: string;
  /** 상위 폴더 이름들(루트 제외). */
  path: string[];
  trackIds: string[];
}

export interface SkipCounts {
  /** 최소 길이보다 짧은 파일(샘플, 원샷 등). */
  tooShort: number;
  /** 앱 내장 샘플러/데모 트랙. */
  builtIn: number;
  /** 팟캐스트, 영상, 스트리밍 항목 등 음악 파일이 아닌 것. */
  nonMusic: number;
  /** 로컬 파일이 없는 항목(스트리밍 전용 등). */
  notLocal: number;
}

export interface ParsedLibrary {
  platform: Platform;
  appVersion?: string;
  tracks: Track[];
  playlists: Playlist[];
  skipped: SkipCounts;
  warnings: string[];
}

/** 짧은 파일(샘플·루프)을 건너뛸지. 이 브라우저에 기억한다 */
const SHORT_KEY = 'crate-reader-include-short';
export const includeShortSaved = (): boolean => { try { return localStorage.getItem(SHORT_KEY) === '1'; } catch { return false; } };
export const saveIncludeShort = (on: boolean) => { try { on ? localStorage.setItem(SHORT_KEY, '1') : localStorage.removeItem(SHORT_KEY); } catch { /* 저장 못 해도 이번엔 적용 */ } };

export interface ParseOptions {
  /** 이보다 짧은 트랙은 건너뜀(초). 기본 30. 0이면 끔. */
  minDurationSec?: number;
}

export interface ResolvedOptions {
  minDurationSec: number;
}

export function resolveOptions(o: ParseOptions = {}): ResolvedOptions {
  return { minDurationSec: o.minDurationSec ?? 30 };
}

export type LibraryErrorCode =
  | 'unknown_format'
  | 'audio_file'
  | 'serato_crate_only'
  | 'truncated'
  | 'malformed'
  | 'empty';

/** 사용자에게 그대로 보여줄 수 있는 메시지를 가진 파싱 오류. */
export class LibraryError extends Error {
  readonly code: LibraryErrorCode;
  constructor(code: LibraryErrorCode, message: string) {
    super(message);
    this.name = 'LibraryError';
    this.code = code;
  }
}
