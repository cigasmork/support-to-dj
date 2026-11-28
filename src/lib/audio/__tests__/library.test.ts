import { describe, expect, it } from 'vitest';
import type { ParsedLibrary, Track } from '../../library/types';
import type { AnalysisResult } from '../analyze';
import { compareCues, compareWithTrack, fillFromAnalysis, gridFromAnalysis, libraryMatcher } from '../library';

const t = (id: string, p: Partial<Track> = {}): Track => ({ id, title: 'Glue', artist: 'Bicep', cues: [], beatgrid: [], durationSec: 300, ...p });
const res = (p: Partial<AnalysisResult> = {}): AnalysisResult =>
  ({
    name: 'Bicep - Glue.wav',
    durationSec: 300.5,
    tempo: { bpm: 128, confidence: 0.8, firstBeatSec: 0.1, downbeatSec: 0.1 + (60 / 128) * 2, alternatives: [] },
    key: { camelot: '8A', name: 'A minor', confidence: 0.6, tuningCents: 0, chroma: [] },
    ...p,
  }) as AnalysisResult;

describe('라이브러리 연결', () => {
  const lib = { tracks: [t('a', { location: 'D:/Music/Bicep - Glue.wav' }), t('b', { title: 'Atlas', location: '/m/x.mp3', durationSec: 200 })] } as ParsedLibrary;
  const find = libraryMatcher(lib);
  it('파일 이름 또는 "아티스트 - 제목", 길이 ±2초', () => {
    expect(find('Bicep - Glue.wav', 300.5)?.id).toBe('a');
    expect(find('bicep_glue.flac', 301)?.id).toBe('a');
    expect(find('Bicep - Atlas.mp3', 200)?.id).toBe('b');
    expect(find('Bicep - Glue.wav', 320)).toBeUndefined();
    expect(find('Other.wav')).toBeUndefined();
  });
});

describe('비교', () => {
  it('BPM 같음·반·두 배·다름, 키 같음·나란한조·인접·다름', () => {
    expect(compareWithTrack(res(), t('a', { bpm: 128, camelot: '8A' }))).toMatchObject({ bpm: 'same', key: 'same' });
    expect(compareWithTrack(res(), t('a', { bpm: 64, camelot: '8B' }))).toMatchObject({ bpm: 'half', key: 'relative' });
    expect(compareWithTrack(res(), t('a', { bpm: 256, camelot: '9A' }))).toMatchObject({ bpm: 'double', key: 'adjacent' });
    expect(compareWithTrack(res(), t('a', { bpm: 124, camelot: '3B' }))).toMatchObject({ bpm: 'differs', key: 'differs' });
    expect(compareWithTrack(res(), t('a'))).toMatchObject({ bpm: 'missing', key: 'missing' });
  });
});

describe('비트그리드·빈 칸 채우기', () => {
  it('첫 박이 마디의 몇 번째인지', () => {
    // 마디 첫 박이 세 번째 박 → 첫 박은 마디의 3번째 박
    expect(gridFromAnalysis(res())).toEqual([{ startSec: 0.1, bpm: 128, beatInBar: 3 }]);
    const r0 = res({ tempo: { bpm: 120, confidence: 1, firstBeatSec: 0.2, downbeatSec: 0.2, alternatives: [] } });
    expect(gridFromAnalysis(r0)[0].beatInBar).toBe(1);
  });
  it('빈 칸만 채운다', () => {
    const a = fillFromAnalysis(t('a'), res());
    expect(a.filled).toEqual(['BPM', '키', '비트그리드']);
    expect(a.track).toMatchObject({ bpm: 128, camelot: '8A', keyRaw: 'Am' });
    const b = fillFromAnalysis(t('b', { bpm: 127.9, camelot: '1A', beatgrid: [{ startSec: 0, bpm: 127.9 }] }), res());
    expect(b.filled).toEqual([]);
    // BPM이 다르면(반/두 배 등) 그리드는 넣지 않는다
    const c = fillFromAnalysis(t('c', { bpm: 64 }), res());
    expect(c.filled).toEqual(['키']);
  });
});

describe('오토 큐·에너지 채우기, 내 핫큐와 비교', () => {
  const barSec = (60 / 128) * 4;
  const st = {
    barSec,
    energy: 7.4,
    sections: [
      { type: 'intro', startBar: 0, bars: 16, startSec: 0.1 },
      { type: 'main', startBar: 16, bars: 32, startSec: 0.1 + 16 * barSec },
      { type: 'break', startBar: 48, bars: 16, startSec: 0.1 + 48 * barSec },
      { type: 'drop', startBar: 64, bars: 32, startSec: 0.1 + 64 * barSec },
    ],
    cues: [
      { slot: 0, label: '시작', type: 'start', bar: 0, sec: 0.1 },
      { slot: 1, label: '인트로 끝', type: 'main', bar: 16, sec: 0.1 + 16 * barSec },
      { slot: 2, label: '브레이크', type: 'break', bar: 48, sec: 0.1 + 48 * barSec },
      { slot: 3, label: '드롭', type: 'drop', bar: 64, sec: 0.1 + 64 * barSec },
    ],
  };
  const r = res({ structure: st as never });

  it('빈 핫큐 슬롯에만, 메모리 큐는 구간마다, 에너지는 코멘트로', () => {
    const tr = t('a', { bpm: 128, camelot: '8A', comment: 'great', cues: [{ type: 'cue', hotcue: 0, startSec: 0.12 }, { type: 'cue', hotcue: null, startSec: 0.1 }] });
    const f = fillFromAnalysis(tr, r, { cues: true, energy: true });
    expect(f.filled).toEqual(['비트그리드', '핫큐 3개', '메모리 큐 3개', '에너지']);
    const hot = f.track.cues.filter((c) => c.hotcue !== null).map((c) => [c.hotcue, c.name]);
    expect(hot).toEqual([
      [0, undefined],
      [1, 'AUTO 인트로 끝'],
      [2, 'AUTO 브레이크'],
      [3, 'AUTO 드롭'],
    ]);
    expect(f.track).toMatchObject({ energy: 7, comment: 'great - Energy 7' });
    // 원본은 그대로
    expect(tr.cues).toHaveLength(2);
    // 옵션을 끄면 큐·에너지는 넣지 않는다
    expect(fillFromAnalysis(tr, r).filled).toEqual(['비트그리드']);
    // BPM이 다르면(반/두 배) 큐 위치를 믿을 수 없어서 넣지 않는다
    expect(fillFromAnalysis(t('b', { bpm: 64 }), r, { cues: true }).filled).toEqual(['키']);
  });

  it('내 핫큐가 오토 큐 ±1마디 안에 몇 개인지', () => {
    const tr = t('a', { cues: [{ type: 'cue', hotcue: 0, startSec: 0.1 }, { type: 'cue', hotcue: 1, startSec: 0.1 + 63.5 * barSec }, { type: 'cue', hotcue: 2, startSec: 0.1 + 80 * barSec }] });
    expect(compareCues(r, tr)).toEqual({ total: 3, matched: 2, misses: [0.1 + 80 * barSec] });
    expect(compareCues(r, t('b'))).toBeUndefined();
  });
});
