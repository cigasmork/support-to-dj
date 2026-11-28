import { seratoVersion } from './parsers/serato';

export type FileKind = 'rekordbox' | 'traktor' | 'virtualdj' | 'apple' | 'serato' | 'serato-crate' | 'audio' | 'unknown';

export interface Detected {
  kind: FileKind;
  /** XML 형식이면 디코딩한 텍스트(다시 디코딩하지 않으려고 같이 돌려준다). */
  text?: string;
}

const AUDIO_EXT = /\.(mp3|wav|aiff?|flac|m4a|aac|ogg|opus|alac|wma)$/i;

const ROOT_KIND: Record<string, FileKind> = {
  DJ_PLAYLISTS: 'rekordbox',
  NML: 'traktor',
  VirtualDJ_Database: 'virtualdj',
  plist: 'apple',
};

function ascii(b: Uint8Array, start: number, len: number): string {
  return String.fromCharCode(...b.subarray(start, start + len));
}

function hasTextBom(b: Uint8Array): boolean {
  return (b[0] === 0xff && b[1] === 0xfe) || (b[0] === 0xfe && b[1] === 0xff) || (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf);
}

function looksLikeAudio(b: Uint8Array): boolean {
  // UTF-16 BOM(FF FE)은 MP3 프레임 동기 비트와 모양이 같아서 먼저 걸러야 한다.
  if (b.length < 12 || hasTextBom(b)) return false;
  const h4 = ascii(b, 0, 4);
  if (h4 === 'fLaC' || h4 === 'OggS' || h4 === 'RIFF' || h4 === 'FORM') return true;
  if (ascii(b, 0, 3) === 'ID3') return true;
  if (ascii(b, 4, 4) === 'ftyp') return true;
  return b[0] === 0xff && (b[1] & 0xe0) === 0xe0; // MP3 프레임 동기 비트
}

/** BOM을 보고 UTF-8 / UTF-16을 골라 디코딩한다. */
export function decodeText(b: Uint8Array): string {
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b.subarray(2));
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b.subarray(2));
  return new TextDecoder('utf-8').decode(b).replace(/^﻿/, '');
}

/** 첫 번째 XML 요소 이름. 선언, 주석, DOCTYPE은 건너뛴다. */
export function xmlRootName(text: string): string | undefined {
  const head = text.slice(0, 65536).replace(/<!--[\s\S]*?-->/g, '');
  return /<(?![?!])([A-Za-z_][\w.:-]*)/.exec(head)?.[1];
}

/** 파일 이름이 아니라 내용으로 형식을 판단한다. */
export function detectKind(name: string, bytes: Uint8Array): Detected {
  const ver = seratoVersion(bytes);
  if (ver !== undefined) return { kind: /crate/i.test(ver) || /\.crate$/i.test(name) ? 'serato-crate' : 'serato' };
  if (looksLikeAudio(bytes) || AUDIO_EXT.test(name)) return { kind: 'audio' };

  const text = decodeText(bytes);
  const root = xmlRootName(text);
  const kind = root ? ROOT_KIND[root] : undefined;
  return kind ? { kind, text } : { kind: 'unknown' };
}
