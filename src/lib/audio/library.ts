/** 오디오 분석 결과와 라이브러리 곡을 잇고, 비교하고, 빈 칸을 채운다. */
import { relation } from '../harmony/camelot';
import { camelotToNoteName } from '../library/keys';
import type { BeatgridMarker, ParsedLibrary, Track } from '../library/types';
import type { AnalysisResult } from './analyze';

const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\.[a-z0-9]+$/, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/** 파일 이름(또는 "아티스트 - 제목")과 길이(±2초)로 라이브러리 곡을 찾는 함수 */
export function libraryMatcher(library: ParsedLibrary | undefined): (fileName: string, durationSec?: number) => Track | undefined {
  const m = new Map<string, Track[]>();
  for (const t of library?.tracks ?? []) {
    const keys = new Set<string>();
    const base = t.location?.split(/[\\/]/).pop();
    if (base) keys.add(fold(base));
    if (t.artist) keys.add(fold(`${t.artist} - ${t.title}`));
    for (const k of keys) (m.get(k) ?? m.set(k, []).get(k)!).push(t);
  }
  return (name, dur) => (m.get(fold(name)) ?? []).find((t) => !dur || !t.durationSec || Math.abs(t.durationSec - dur) <= 2);
}

export type BpmMatch = 'same' | 'half' | 'double' | 'differs' | 'missing';
export type KeyMatch = 'same' | 'relative' | 'adjacent' | 'differs' | 'missing';

export interface Comparison {
  bpm: BpmMatch;
  key: KeyMatch;
  libBpm?: number;
  libKey?: string;
}

export function compareWithTrack(r: AnalysisResult, t: Track): Comparison {
  let bpm: BpmMatch = 'missing';
  if (t.bpm && r.tempo) {
    const a = r.tempo.bpm;
    const near = (x: number) => Math.abs(t.bpm! - x) <= Math.max(0.15, x * 0.002);
    bpm = near(a) ? 'same' : near(a / 2) ? 'half' : near(a * 2) ? 'double' : 'differs';
  }
  let key: KeyMatch = 'missing';
  if (t.camelot && r.key) {
    if (t.camelot === r.key.camelot) key = 'same';
    else {
      const rel = relation(t.camelot, r.key.camelot);
      key = rel?.id === 'mode' ? 'relative' : rel && (rel.id === 'up1' || rel.id === 'down1') ? 'adjacent' : 'differs';
    }
  }
  return { bpm, key, libBpm: t.bpm, libKey: t.camelot };
}

/** 분석 결과의 비트그리드(Rekordbox·Traktor 형식: 첫 박 위치와 그 박이 마디의 몇 번째인지) */
export function gridFromAnalysis(r: AnalysisResult): BeatgridMarker[] {
  if (!r.tempo) return [];
  const period = 60 / r.tempo.bpm;
  const k = Math.round((r.tempo.downbeatSec - r.tempo.firstBeatSec) / period) % 4;
  return [{ startSec: r.tempo.firstBeatSec, bpm: r.tempo.bpm, beatInBar: ((4 - k) % 4) + 1 }];
}

/** 라이브러리 곡의 빈 칸(BPM·키·비트그리드)만 분석값으로 채운 사본 */
export function fillFromAnalysis(t: Track, r: AnalysisResult): { track: Track; filled: string[] } {
  const n: Track = { ...t };
  const filled: string[] = [];
  if (!t.bpm && r.tempo) {
    n.bpm = r.tempo.bpm;
    filled.push('BPM');
  }
  if (!t.camelot && r.key) {
    n.camelot = r.key.camelot;
    // Rekordbox XML은 음이름(Am, F#)으로 적는다
    n.keyRaw = camelotToNoteName(r.key.camelot) ?? r.key.camelot;
    filled.push('키');
  }
  if (!t.beatgrid.length && r.tempo && (!t.bpm || Math.abs(t.bpm - r.tempo.bpm) < 0.2)) {
    n.beatgrid = gridFromAnalysis(r);
    filled.push('비트그리드');
  }
  return { track: n, filled };
}
