import { parseLibraryFiles, type InputFile } from '../index';

export const enc = (s: string) => new TextEncoder().encode(s);

export function parseText(name: string, text: string) {
  return parseLibraryFiles([{ name, bytes: enc(text) }]);
}

export function parseFiles(files: InputFile[]) {
  return parseLibraryFiles(files);
}

// ---- Serato 바이너리 인코더(테스트용) ----
function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export function utf16be(s: string): Uint8Array {
  const out = new Uint8Array(s.length * 2);
  for (let i = 0; i < s.length; i++) {
    out[i * 2] = s.charCodeAt(i) >> 8;
    out[i * 2 + 1] = s.charCodeAt(i) & 0xff;
  }
  return out;
}

export function u32(n: number): Uint8Array {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n);
  return b;
}

export function rec(tag: string, ...payload: Uint8Array[]): Uint8Array {
  const body = concat(payload);
  const head = new Uint8Array(8);
  for (let i = 0; i < 4; i++) head[i] = tag.charCodeAt(i);
  new DataView(head.buffer).setUint32(4, body.length);
  return concat([head, body]);
}

export const t = (tag: string, s: string) => rec(tag, utf16be(s));
export const seratoFile = (...recs: Uint8Array[]) => concat(recs);
