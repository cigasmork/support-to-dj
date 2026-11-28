/**
 * Serato 크레이트(.crate) 내보내기. 플레이리스트만 옮긴다.
 * (Serato의 큐·비트그리드는 각 음원 파일 태그에 저장돼서 브라우저에서는 쓸 수 없다.)
 *
 * 형식: [태그 4바이트][길이 uint32 BE][데이터] 레코드의 나열. 문자열은 UTF-16BE.
 *   vrsn "1.0/Serato ScratchLive Crate", 열 정보(osrt, ovct …), otrk { ptrk 경로 } 반복
 * 경로는 음악이 있는 드라이브 루트 기준 상대 경로다. 크레이트 파일은 그 드라이브의 _Serato_/Subcrates 폴더에 넣는다.
 * 하위 크레이트는 파일 이름의 "%%"로 나타낸다(Sets%%Peak Time.crate).
 */
import type { Track } from '../library/types';
import { makeZip } from '../zip';
import type { ExportPlaylist } from './index';

function utf16be(s: string): Uint8Array {
  const out = new Uint8Array(s.length * 2);
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    out[i * 2] = c >> 8;
    out[i * 2 + 1] = c & 0xff;
  }
  return out;
}

function rec(tag: string, ...payload: Uint8Array[]): Uint8Array {
  const len = payload.reduce((a, p) => a + p.length, 0);
  const out = new Uint8Array(8 + len);
  for (let i = 0; i < 4; i++) out[i] = tag.charCodeAt(i);
  new DataView(out.buffer).setUint32(4, len);
  let o = 8;
  for (const p of payload) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

const txt = (tag: string, s: string) => rec(tag, utf16be(s));

/** 경로 → Serato 크레이트 경로(드라이브 루트 기준). 어느 드라이브인지도 돌려준다. */
export function seratoCratePath(path: string): { drive: string; path: string } {
  const p = path.replace(/\\/g, '/');
  const win = p.match(/^([A-Za-z]:)\/(.*)$/);
  if (win) return { drive: win[1].toUpperCase(), path: win[2] };
  const ext = p.match(/^\/Volumes\/([^/]+)\/(.*)$/);
  if (ext) return { drive: ext[1], path: ext[2] };
  return { drive: '', path: p.replace(/^\/+/, '') };
}

const COLUMNS = ['song', 'artist', 'bpm', 'key', 'album', 'length', 'comment'];

/** 크레이트 하나 */
export function toSeratoCrate(list: Track[]): { bytes: Uint8Array; written: number; skippedNoLocation: number; drives: Set<string> } {
  const parts: Uint8Array[] = [txt('vrsn', '1.0/Serato ScratchLive Crate'), rec('osrt', txt('tvcn', 'song'), rec('brev', new Uint8Array([0])))];
  for (const c of COLUMNS) parts.push(rec('ovct', txt('tvcn', c), txt('tvcw', '0')));
  let written = 0;
  let skipped = 0;
  const drives = new Set<string>();
  const seen = new Set<string>();
  for (const t of list) {
    if (!t.location) {
      skipped++;
      continue;
    }
    const sp = seratoCratePath(t.location);
    if (seen.has(sp.path)) continue;
    seen.add(sp.path);
    drives.add(sp.drive);
    parts.push(rec('otrk', txt('ptrk', sp.path)));
    written++;
  }
  const len = parts.reduce((a, p) => a + p.length, 0);
  const bytes = new Uint8Array(len);
  let o = 0;
  for (const p of parts) {
    bytes.set(p, o);
    o += p.length;
  }
  return { bytes, written, skippedNoLocation: skipped, drives };
}

/** 파일 이름에 쓸 수 없는 문자와 "%%"를 정리한다 */
const crateSafe = (s: string) => s.replace(/%%/g, '%').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').trim() || 'crate';

/** 크레이트 파일 이름: 폴더 경로를 %%로 잇는다 */
export function crateFileName(name: string, path: string[] = []): string {
  return [...path, name].map(crateSafe).join('%%') + '.crate';
}

/** 여러 크레이트 → ZIP(Subcrates/…crate). 같은 이름은 (2)를 붙인다. */
export function toSeratoCratesZip(
  playlists: ExportPlaylist[],
  tracks: Map<string, Track>,
  folder?: string,
): { zip: Uint8Array; files: number; written: number; skippedNoLocation: number; drives: Set<string> } {
  const files: { name: string; data: Uint8Array }[] = [];
  const used = new Set<string>();
  const drives = new Set<string>();
  const ids = new Set<string>();
  const skippedIds = new Set<string>();
  for (const pl of playlists) {
    const list = pl.trackIds.map((id) => tracks.get(id)).filter((t): t is Track => !!t);
    const r = toSeratoCrate(list);
    for (const t of list) (t.location ? ids : skippedIds).add(t.id);
    r.drives.forEach((d) => drives.add(d));
    if (!r.written) continue;
    const path = [...(folder ? [folder] : []), ...(pl.path ?? [])];
    let name = crateFileName(pl.name, path);
    for (let n = 2; used.has(name); n++) name = crateFileName(`${pl.name} (${n})`, path);
    used.add(name);
    files.push({ name: `Subcrates/${name}`, data: r.bytes });
  }
  return { zip: makeZip(files), files: files.length, written: ids.size, skippedNoLocation: skippedIds.size, drives };
}
