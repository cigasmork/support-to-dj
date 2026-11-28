/** 오디오 분석 결과와 라이브러리 곡을 잇고, 비교하고, 빈 칸을 채운다. */
import { relation } from '../harmony/camelot';
import { camelotToNoteName } from '../library/keys';
import type { BeatgridMarker, Cue, ParsedLibrary, Track } from '../library/types';
import type { AnalysisResult } from './analyze';
import { energyFrom, type AutoCue, type EnergyWeights, type SectionType } from './structure';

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

/** 오토 큐 색(Rekordbox 핫큐 색과 비슷하게): 시작 초록, 인트로 끝 파랑, 브레이크 보라, 드롭 빨강, 아웃트로 노랑 */
export const CUE_COLOR: Record<SectionType | 'start', string> = {
  start: '#28e214',
  intro: '#28e214',
  main: '#1e90ff',
  break: '#a040ff',
  drop: '#e6282f',
  outro: '#ffd700',
};

export interface FillOptions {
  /** 비트그리드에 맞춘 오토 큐(빈 핫큐 슬롯 + 구간마다 메모리 큐) */
  cues?: boolean;
  /** 에너지가 없으면 코멘트에 "Energy N" */
  energy?: boolean;
  /** 사용자 라이브러리로 다시 맞춘 에너지 가중치 */
  weights?: EnergyWeights;
}

/**
 * 라이브러리 곡의 빈 칸만 분석값으로 채운 사본.
 * - BPM·키·비트그리드: 비어 있을 때만(그리드는 BPM이 같을 때만)
 * - 오토 큐: 사용자가 찍은 핫큐 슬롯은 건드리지 않고 빈 슬롯에만. 메모리 큐는 0.1초 안에 큐가 없을 때만
 * - 에너지: 곡에 에너지가 없을 때 코멘트 끝에 "Energy N"(Mixed In Key 방식이라 다른 도구도 읽는다)
 */
export function fillFromAnalysis(t: Track, r: AnalysisResult, opts: FillOptions = {}): { track: Track; filled: string[] } {
  const n: Track = { ...t, cues: [...t.cues] };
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
  const sameTempo = r.tempo && (!t.bpm || Math.abs(t.bpm - r.tempo.bpm) < 0.2);
  if (!t.beatgrid.length && r.tempo && sameTempo) {
    n.beatgrid = gridFromAnalysis(r);
    filled.push('비트그리드');
  }
  const st = r.structure;
  if (opts.cues && st && sameTempo) {
    const used = new Set(t.cues.filter((c) => c.hotcue !== null).map((c) => c.hotcue));
    let hot = 0;
    let mem = 0;
    for (const c of st.cues) {
      if (used.has(c.slot)) continue;
      n.cues.push({ type: 'cue', hotcue: c.slot, startSec: c.sec, name: `AUTO ${c.label}`, color: CUE_COLOR[c.type] });
      hot++;
    }
    for (const sec of st.sections) {
      if (n.cues.some((c) => c.hotcue === null && Math.abs(c.startSec - sec.startSec) < 0.1)) continue;
      n.cues.push({ type: 'cue', hotcue: null, startSec: sec.startSec, name: `AUTO ${sectionName(sec.type)}` });
      mem++;
    }
    n.cues.sort((a, b) => a.startSec - b.startSec);
    if (hot) filled.push(`핫큐 ${hot}개`);
    if (mem) filled.push(`메모리 큐 ${mem}개`);
  }
  if (opts.energy && st && t.energy === undefined) {
    const e = Math.max(1, Math.min(10, Math.round(opts.weights && st.features ? energyFrom(st.features, opts.weights) : st.energy)));
    n.energy = e;
    n.comment = t.comment ? `${t.comment} - Energy ${e}` : `Energy ${e}`;
    filled.push('에너지');
  }
  return { track: n, filled };
}

const SECTION_NAME: Record<SectionType, string> = { intro: '인트로', main: '메인', break: '브레이크', drop: '드롭', outro: '아웃트로' };
const sectionName = (t: SectionType) => SECTION_NAME[t];

/** 사용자가 찍은 핫큐가 오토 큐(구간 시작 포함) ±1마디 안에 몇 개 있는지 */
export function compareCues(r: AnalysisResult, t: Track): { total: number; matched: number; misses: number[] } | undefined {
  const st = r.structure;
  const hot = t.cues.filter((c: Cue) => c.hotcue !== null);
  if (!st || !hot.length) return undefined;
  const marks = [...st.cues.map((c: AutoCue) => c.sec), ...st.sections.map((s) => s.startSec)];
  const misses: number[] = [];
  let matched = 0;
  for (const c of hot) {
    if (marks.some((m) => Math.abs(m - c.startSec) <= st.barSec + 0.05)) matched++;
    else misses.push(c.startSec);
  }
  return { total: hot.length, matched, misses };
}
