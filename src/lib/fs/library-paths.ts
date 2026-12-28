/**
 * 폴더 안 파일과 불러온 DJ 라이브러리 곡을 경로로 잇는다.
 * 브라우저는 고른 폴더의 실제 위치(C:\Music 등)를 알려 주지 않으므로, "폴더이름/하위경로"로 끝나는 곡을 찾는다.
 */
import type { Track } from '../library/types';

const norm = (p: string) => p.replace(/\\/g, '/').normalize('NFC').toLowerCase();

/** 폴더 안 경로 → 라이브러리 곡. 같은 끝 경로를 가진 곡이 여럿이면 어느 것인지 모르므로 뺀다 */
export function matchLibraryTracks(tracks: Track[], rootName: string, paths: string[]): Map<string, Track> {
  const want = new Map(paths.map((p) => [norm(`/${rootName}/${p}`), p]));
  const found = new Map<string, Track[]>();
  for (const t of tracks) {
    if (!t.location) continue;
    const loc = norm(t.location);
    // 끝에서부터 "/폴더이름/…" 후보를 하나씩 본다(경로 깊이만큼)
    for (let i = loc.lastIndexOf('/'); i >= 0; i = loc.lastIndexOf('/', i - 1)) {
      const p = want.get(loc.slice(i));
      if (p) { (found.get(p) ?? found.set(p, []).get(p)!).push(t); break; }
      if (i === 0) break;
    }
  }
  const out = new Map<string, Track>();
  for (const [p, list] of found) if (list.length === 1) out.set(p, list[0]);
  return out;
}

/** 이름을 바꾼 뒤의 곡(경로 끝의 파일 이름만 바꾼다. 구분자와 드라이브 표기는 원래대로) */
export function withNewFileName(t: Track, newName: string): Track {
  const loc = t.location ?? '';
  const cut = Math.max(loc.lastIndexOf('/'), loc.lastIndexOf('\\'));
  return { ...t, location: loc.slice(0, cut + 1) + newName, fileType: newName.split('.').pop()?.toLowerCase() ?? t.fileType };
}
