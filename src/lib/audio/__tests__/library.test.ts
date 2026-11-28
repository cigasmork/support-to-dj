import { describe, expect, it } from 'vitest';
import type { ParsedLibrary, Track } from '../../library/types';
import type { AnalysisResult } from '../analyze';
import { compareWithTrack, fillFromAnalysis, gridFromAnalysis, libraryMatcher } from '../library';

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
