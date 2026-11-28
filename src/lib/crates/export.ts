/** 여러 크레이트를 한 번에 내보낸다: m3u8 묶음(ZIP) 또는 폴더가 있는 Rekordbox XML 하나. */
import { safeFileName, toM3u8, toRekordboxXml } from '../export';
import type { Platform, Track } from '../library/types';
import { makeZip } from '../zip';

export interface CrateOut {
  name: string;
  /** 폴더(묶음) 이름. 없으면 맨 위 */
  group?: string;
  tracks: Track[];
}

export function cratesToZip(crates: CrateOut[]): { zip: Uint8Array; files: number; written: number; skippedNoLocation: number } {
  const enc = new TextEncoder();
  const used = new Set<string>();
  const files: { name: string; data: Uint8Array }[] = [];
  let written = 0;
  let skipped = 0;
  for (const c of crates) {
    const r = toM3u8(c.name, c.tracks);
    written += r.written;
    skipped += r.skippedNoLocation;
    if (!r.written) continue;
    const dir = c.group ? `${safeFileName(c.group)}/` : '';
    let name = `${dir}${safeFileName(c.name)}.m3u8`;
    for (let n = 2; used.has(name); n++) name = `${dir}${safeFileName(c.name)} (${n}).m3u8`;
    used.add(name);
    files.push({ name, data: enc.encode(r.text) });
  }
  return { zip: makeZip(files), files: files.length, written, skippedNoLocation: skipped };
}

export function cratesToRekordboxXml(crates: CrateOut[], sourcePlatform: Platform) {
  const all = new Map<string, Track>();
  for (const c of crates) for (const t of c.tracks) all.set(t.id, t);
  return toRekordboxXml(
    crates.map((c) => ({ name: c.name, trackIds: c.tracks.map((t) => t.id), path: c.group ? [c.group] : [] })),
    all,
    { sourcePlatform, folder: 'Smart crates' },
  );
}
