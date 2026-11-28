import type { ParsedLibrary } from './types';

export interface LibrarySummary {
  trackCount: number;
  withBpm: number;
  withKey: number;
  withHotCues: number;
  hotCueCount: number;
  playlistCount: number;
  totalDurationSec: number;
  /** 320kbps보다 낮은 손실 압축 파일 수. */
  lowBitrate: number;
  bpmMedian?: number;
  genres: { name: string; count: number }[];
  keys: { camelot: string; count: number }[];
  firstAdded?: string;
  lastAdded?: string;
}

const LOSSY = new Set(['mp3', 'm4a', 'aac', 'ogg', 'opus', 'wma']);

function topCounts(values: (string | undefined)[], limit: number): { name: string; count: number }[] {
  const m = new Map<string, number>();
  for (const v of values) if (v) m.set(v, (m.get(v) ?? 0) + 1);
  return [...m.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([name, count]) => ({ name, count }));
}

export function computeSummary(lib: ParsedLibrary): LibrarySummary {
  const t = lib.tracks;
  const bpms = t.map((x) => x.bpm).filter((b): b is number => b !== undefined).sort((a, b) => a - b);
  const added = t.map((x) => x.dateAdded).filter((d): d is string => !!d).sort();
  const hot = t.map((x) => x.cues.filter((c) => c.hotcue !== null).length);
  return {
    trackCount: t.length,
    withBpm: bpms.length,
    withKey: t.filter((x) => x.camelot).length,
    withHotCues: hot.filter((n) => n > 0).length,
    hotCueCount: hot.reduce((a, b) => a + b, 0),
    playlistCount: lib.playlists.length,
    totalDurationSec: t.reduce((a, x) => a + (x.durationSec ?? 0), 0),
    lowBitrate: t.filter((x) => x.fileType && LOSSY.has(x.fileType) && x.bitrateKbps && x.bitrateKbps < 315).length,
    bpmMedian: bpms.length ? bpms[Math.floor(bpms.length / 2)] : undefined,
    genres: topCounts(t.map((x) => x.genre), 8),
    keys: topCounts(t.map((x) => x.camelot), 24).map(({ name, count }) => ({ camelot: name, count })),
    firstAdded: added[0],
    lastAdded: added[added.length - 1],
  };
}
