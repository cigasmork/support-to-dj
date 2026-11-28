import { describe, expect, it } from 'vitest';
import { parseLibraryFiles } from '../../library';
import { sampleRekordboxXml } from '../../library/sample';
import type { Cue, Track } from '../../library/types';
import { describePlan, gridOffset, mergesToRekordboxXml, planAllMerges, planMerge } from '../merge';

const hot = (slot: number, s: number): Cue => ({ type: 'cue', hotcue: slot, startSec: s });
const mem = (s: number): Cue => ({ type: 'cue', hotcue: null, startSec: s });
const t = (id: string, p: Partial<Track> = {}): Track => ({ id, title: 'Song', artist: 'A', cues: [], beatgrid: [], durationSec: 300, location: `/m/${id}`, ...p });

describe('시작점 차이', () => {
  it('격자 BPM이 같으면 첫 박 차이만큼, 다른 박에 걸렸으면 가장 가까운 박으로', () => {
    const k = t('k', { beatgrid: [{ startSec: 0.12, bpm: 125 }] });
    expect(gridOffset(k, t('d', { beatgrid: [{ startSec: 0.146, bpm: 125 }] }))).toEqual({ offsetSec: -0.026, alignment: 'grid' });
    // 120 BPM(한 박 0.5초)에서 0.48초 차이 = 한 박 - 0.02초 → +0.02초로 맞춘다
    const k120 = t('k', { beatgrid: [{ startSec: 0.12, bpm: 120 }] });
    expect(gridOffset(k120, t('d', { beatgrid: [{ startSec: 0.6, bpm: 120 }] })).offsetSec).toBeCloseTo(0.02, 3);
    expect(gridOffset(k, t('d', { beatgrid: [{ startSec: 0.2, bpm: 126 }] }))).toEqual({ offsetSec: 0, alignment: 'none' });
    expect(gridOffset(t('k'), t('d'))).toEqual({ offsetSec: 0, alignment: 'none' });
  });
});

describe('합치기', () => {
  it('같은 편집본이면 핫큐·메모리 큐를 시작점 보정해서 옮긴다', () => {
    const keep = t('k', { beatgrid: [{ startSec: 0.1, bpm: 120 }], cues: [hot(0, 0.1)] });
    const donor = t('d', { durationSec: 300.8, beatgrid: [{ startSec: 0.15, bpm: 120 }], cues: [hot(0, 0.15), hot(1, 64.15), hot(2, 128.15), mem(32.15), { type: 'loop', hotcue: 3, startSec: 10.15, endSec: 12.15 }] });
    const p = planMerge(keep, [donor]);
    expect(p.cue).toMatchObject({ fromId: 'd', offsetSec: -0.05, alignment: 'grid', uncertain: false, hotcues: 3, memory: 1, slotTaken: 0 });
    expect(p.merged.cues.map((c) => [c.hotcue, c.startSec, c.endSec])).toEqual([
      [0, 0.1, undefined],
      [3, 10.1, 12.1],
      [null, 32.1, undefined],
      [1, 64.1, undefined],
      [2, 128.1, undefined],
    ]);
    // 원본은 그대로
    expect(keep.cues).toHaveLength(1);
    expect(p.changed).toBe(true);
  });

  it('같은 슬롯이 이미 있으면 남길 파일 것을 쓰고 개수만 센다', () => {
    const keep = t('k', { cues: [hot(0, 5)] });
    const donor = t('d', { cues: [hot(0, 9), hot(1, 20)] });
    const p = planMerge(keep, [donor]);
    expect(p.cue).toMatchObject({ hotcues: 1, slotTaken: 1, alignment: 'none', uncertain: true });
    expect(p.merged.cues.find((c) => c.hotcue === 0)!.startSec).toBe(5);
  });

  it('길이가 다른 편집본에서는 큐를 옮기지 않는다', () => {
    const keep = t('k', { durationSec: 402 });
    const ext = t('e', { durationSec: 431, cues: [hot(0, 1)] });
    const p = planMerge(keep, [ext]);
    expect(p.cue).toBeUndefined();
    expect(p.skipped).toEqual([{ id: 'e', reason: '길이가 달라(7:11 ↔ 6:42) 다른 편집본' }]);
    const unknown = planMerge(t('k', { durationSec: undefined }), [ext]);
    expect(unknown.skipped[0].reason).toContain('길이를 몰라');
  });

  it('핫큐가 가장 많은 같은 편집본 하나에서만 옮긴다', () => {
    const p = planMerge(t('k'), [t('a', { cues: [hot(0, 1)] }), t('b', { cues: [hot(0, 2), hot(1, 3)] })]);
    expect(p.cue?.fromId).toBe('b');
    expect(p.skipped).toEqual([{ id: 'a', reason: '큐가 더 많은 다른 파일에서 옮김' }]);
  });

  it('비트그리드는 남길 파일에 없을 때만, 태그는 빈 칸만, 재생 수는 합친다', () => {
    const keep = t('k', { genre: 'Techno', playCount: 2, rating: 3, dateAdded: '2025-01-01' });
    const donor = t('d', { genre: 'House', label: 'Ninja', camelot: '8A', keyRaw: 'Am', bpm: 124, playCount: 10, rating: 4, dateAdded: '2022-05-05', beatgrid: [{ startSec: 0.2, bpm: 124 }] });
    const p = planMerge(keep, [donor]);
    expect(p.grid).toEqual({ fromId: 'd' });
    expect(p.merged).toMatchObject({ genre: 'Techno', label: 'Ninja', camelot: '8A', keyRaw: 'Am', bpm: 124, rating: 4, playCount: 12, dateAdded: '2022-05-05' });
    expect(p.tags).toEqual(['레이블', 'BPM', '키', '별점', '추가한 날']);
    expect(p.plays).toEqual({ from: 2, to: 12 });
  });

  it('옮길 게 없으면 changed=false', () => {
    const p = planMerge(t('k', { cues: [hot(0, 1)] }), [t('d')]);
    expect(p.changed).toBe(false);
  });
});

describe('예시 라이브러리', () => {
  const lib = parseLibraryFiles([{ name: 's.xml', bytes: new TextEncoder().encode(sampleRekordboxXml()) }]);
  const byId = new Map(lib.tracks.map((x) => [x.id, x]));
  const plans = planAllMerges(lib.tracks);

  it('Neon Ferry: MP3의 핫큐 4개를 WAV로 26ms 당겨서 옮긴다', () => {
    const p = plans.find((x) => byId.get(x.keepId)!.title === 'Neon Ferry')!;
    expect(byId.get(p.keepId)!.fileType).toBe('wav');
    expect(p.cue).toMatchObject({ hotcues: 4, offsetSec: -0.026, alignment: 'grid', uncertain: false });
    expect(p.merged.cues[0].startSec).toBe(0.12);
    expect(p.merged).toMatchObject({ rating: 4, playCount: 21, dateAdded: '2023-06-01' });
    expect(describePlan(p, byId)[0]).toEqual({ text: '핫큐 4개 ← MP3 320kbps · -26ms 보정', tone: 'ok' });
  });

  it('Copper Harbour: Extended는 길이가 달라 건너뛴다', () => {
    const p = plans.find((x) => byId.get(x.keepId)!.title === 'Copper Harbour')!;
    expect(describePlan(p, byId).find((l) => l.text.includes('다른 편집본'))?.tone).toBe('skip');
  });

  it('Rekordbox XML로 내보내고 다시 읽으면 남길 파일에 큐가 있다', () => {
    const x = mergesToRekordboxXml(plans, lib.tracks, 'rekordbox', '전체');
    const back = parseLibraryFiles([{ name: 'o.xml', bytes: new TextEncoder().encode(x.text) }]);
    const names = back.playlists.map((p) => p.name);
    expect(names).toEqual(['전체 · 남길 파일 (큐·태그 합침)', '전체 · 지울 후보']);
    const ferry = back.tracks.filter((x) => x.title === 'Neon Ferry');
    const wav = ferry.find((x) => x.fileType === 'wav')!;
    expect(wav.cues.filter((c) => c.hotcue !== null)).toHaveLength(4);
    expect(back.playlists[0].trackIds).toContain(wav.id);
  });
});
