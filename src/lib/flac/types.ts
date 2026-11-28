/** 정수 PCM. 채널마다 Int32Array 하나. */
export interface Pcm {
  sampleRate: number;
  bitsPerSample: number;
  channels: Int32Array[];
}

/** 화면에서 고치는 태그. 비어 있으면 쓰지 않는다. */
export interface AudioTags {
  title?: string;
  artist?: string;
  album?: string;
  albumArtist?: string;
  genre?: string;
  year?: string;
  trackNumber?: string;
  label?: string;
  remixer?: string;
  composer?: string;
  bpm?: string;
  key?: string;
  comment?: string;
  isrc?: string;
}

export const TAG_FIELDS: { key: keyof AudioTags; label: string; vorbis: string }[] = [
  { key: 'title', label: '제목', vorbis: 'TITLE' },
  { key: 'artist', label: '아티스트', vorbis: 'ARTIST' },
  { key: 'album', label: '앨범', vorbis: 'ALBUM' },
  { key: 'albumArtist', label: '앨범 아티스트', vorbis: 'ALBUMARTIST' },
  { key: 'genre', label: '장르', vorbis: 'GENRE' },
  { key: 'year', label: '연도', vorbis: 'DATE' },
  { key: 'trackNumber', label: '트랙', vorbis: 'TRACKNUMBER' },
  { key: 'label', label: '레이블', vorbis: 'LABEL' },
  { key: 'remixer', label: '리믹서', vorbis: 'REMIXER' },
  { key: 'composer', label: '작곡', vorbis: 'COMPOSER' },
  { key: 'bpm', label: 'BPM', vorbis: 'BPM' },
  { key: 'key', label: '키', vorbis: 'INITIALKEY' },
  { key: 'comment', label: '코멘트', vorbis: 'COMMENT' },
  { key: 'isrc', label: 'ISRC', vorbis: 'ISRC' },
];

export interface Picture {
  mime: string;
  data: Uint8Array;
  description?: string;
  width?: number;
  height?: number;
}

export class AudioFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AudioFileError';
  }
}
