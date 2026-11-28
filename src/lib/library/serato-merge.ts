/**
 * 음원 폴더의 Serato 태그(큐·비트그리드)를 라이브러리 곡에 채운다.
 * 파일 ↔ 곡 맞추기: 파일 이름이 같은 곡 중 경로 끝부분이 가장 많이 겹치는 곡.
 * (Serato 경로는 드라이브 기준 "Users/me/Music/a.mp3", 폴더 고르기는 고른 폴더 기준 "Music/a.mp3"라서 끝에서부터 비교한다.)
 */
import { readSeratoTags } from './serato-tags';
import type { ParsedLibrary, Track } from './types';

const parts = (p: string) => p.replace(/\\/g, '/').toLowerCase().split('/').filter(Boolean);

export interface AudioFileRef {
  /** 폴더 고르기면 webkitRelativePath, 아니면 파일 이름 */
  path: string;
  file: Blob;
}

/** 곡 id → 파일. 한 파일은 한 곡에만 */
export function matchFiles(tracks: Track[], files: AudioFileRef[]): Map<string, AudioFileRef> {
  const byName = new Map<string, AudioFileRef[]>();
  for (const f of files) {
    const p = parts(f.path);
    const name = p[p.length - 1];
    if (name) (byName.get(name) ?? byName.set(name, []).get(name)!).push(f);
  }
  const used = new Set<AudioFileRef>();
  const out = new Map<string, AudioFileRef>();
  for (const t of tracks) {
    if (!t.location) continue;
    const tp = parts(t.location);
    const cands = (byName.get(tp[tp.length - 1]) ?? []).filter((f) => !used.has(f));
    let best: AudioFileRef | undefined;
    let bestScore = -1;
    for (const f of cands) {
      const fp = parts(f.path);
      let k = 0;
      while (k < fp.length && k < tp.length && fp[fp.length - 1 - k] === tp[tp.length - 1 - k]) k++;
      if (k > bestScore) {
        bestScore = k;
        best = f;
      }
    }
    if (best) {
      used.add(best);
      out.set(t.id, best);
    }
  }
  return out;
}

export interface MergeSummary {
  files: number;
  matched: number;
  withTags: number;
  hotcues: number;
  loops: number;
  grids: number;
  /** 이미 큐가 있어서 건드리지 않은 곡 */
  kept: number;
  unmatched: string[];
}

export async function readSeratoFolder(
  lib: ParsedLibrary,
  files: AudioFileRef[],
  onProgress?: (done: number, total: number) => void,
  signal?: AbortSignal,
): Promise<{ library: ParsedLibrary; summary: MergeSummary }> {
  const map = matchFiles(lib.tracks, files);
  const matchedFiles = new Set(map.values());
  const summary: MergeSummary = {
    files: files.length,
    matched: map.size,
    withTags: 0,
    hotcues: 0,
    loops: 0,
    grids: 0,
    kept: 0,
    unmatched: files.filter((f) => !matchedFiles.has(f)).map((f) => f.path),
  };
  const entries = [...map.entries()];
  const results = new Map<string, Awaited<ReturnType<typeof readSeratoTags>>>();
  let done = 0;
  // 4개씩 동시에(파일마다 태그 부분만 읽어서 가볍다)
  const queue = [...entries];
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      for (;;) {
        if (signal?.aborted) throw new DOMException('취소했어요.', 'AbortError');
        const e = queue.shift();
        if (!e) return;
        try {
          results.set(e[0], await readSeratoTags(e[1].file));
        } catch {
          results.set(e[0], undefined);
        }
        onProgress?.(++done, entries.length);
      }
    }),
  );
  const tracks = lib.tracks.map((t) => {
    const tags = results.get(t.id);
    if (!tags) return t;
    summary.withTags++;
    const n: Track = { ...t };
    if (!t.cues.length && tags.cues.length) {
      n.cues = tags.cues;
      summary.hotcues += tags.cues.filter((c) => c.hotcue !== null).length;
      summary.loops += tags.cues.filter((c) => c.type === 'loop').length;
    } else if (t.cues.length) summary.kept++;
    if (!t.beatgrid.length && tags.beatgrid.length) {
      n.beatgrid = tags.beatgrid;
      summary.grids++;
    }
    return n;
  });
  const warnings = lib.warnings.filter((w) => !w.startsWith('Serato 큐 포인트와'));
  return { library: { ...lib, tracks, warnings }, summary };
}
