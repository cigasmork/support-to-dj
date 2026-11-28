import { describe, expect, it } from 'vitest';
import { parseLibraryFiles } from '../../library';
import type { Track } from '../../library/types';
import { toRekordboxXml } from '../../export';
import { mixOutSec, overlapBars, setTimeline, transitionCues } from '../cues';

const t = (id: string, p: Partial<Track> = {}): Track => ({
  id,
  title: `Song ${id}`,
  artist: 'A',
  bpm: 120,
  camelot: '8A',
  durationSec: 360,
  location: `/m/${id}.mp3`,
  cues: [],
  beatgrid: [{ startSec: 0.2, bpm: 120 }],
  ...p,
});

describe('겹칠 마디', () => {
  it('키 이동 방법·템포에 따라', () => {
    expect(overlapBars(t('a'), t('b'))).toEqual({ bars: 32, tempo: 'blend' }); // 같은 키 = 블렌드
    expect(overlapBars(t('a'), t('b', { camelot: '8B' })).bars).toBe(32); // 같은 번호 장·단조 전환(블렌드)
    expect(overlapBars(t('a'), t('b', { camelot: '10A' })).bars).toBe(16); // +2 = 짧게 섞기
    expect(overlapBars(t('a'), t('b', { camelot: '3B' })).bars).toBe(4); // 충돌
    expect(overlapBars(t('a'), t('b', { bpm: 132 }))).toEqual({ bars: 8, tempo: 'ride' }); // 10%
    expect(overlapBars(t('a'), t('b', { bpm: 174 }))).toEqual({ bars: 0, tempo: 'echo' });
    expect(overlapBars(t('a'), t('b', { bpm: 240 })).tempo).toBe('half'); // 다음 곡을 하프 타임으로
  });
});

describe('아웃 지점', () => {
  it('곡의 65% 지점 바로 앞 8마디 경계. 겹침이 곡 안에 다 들어가지 않으면 더 앞으로', () => {
    // 120BPM: 1마디 2초, 8마디 16초. 360초 곡: 0.2 + 359.8 × 0.65 = 234.07 이하의 0.2 + 16n → 224.2
    expect(mixOutSec(t('a'), 32)).toBe(224.2);
    expect(mixOutSec(t('a'), 0)).toBe(224.2);
    // 끝까지 튼다고 하면: 겹침 32마디 + 여유 2마디(68초)가 들어가야 하므로 292 이하 → 288.2, 에코는 끝 16초 전 → 336.2
    expect(mixOutSec(t('a'), 32, 1)).toBe(288.2);
    expect(mixOutSec(t('a'), 0, 1)).toBe(336.2);
    expect(mixOutSec(t('a', { bpm: undefined }), 16)).toBeUndefined();
    expect(mixOutSec(t('a', { durationSec: 40 }), 32)).toBeUndefined();
  });
});

describe('전환 큐', () => {
  it('앞 곡 아웃, 다음 곡 인·다 빼기. 원래 곡은 그대로', () => {
    const a = t('a', { cues: [{ type: 'cue', hotcue: 0, startSec: 0.2 }] });
    const b = t('b', { camelot: '10A' });
    const c = t('c', { bpm: 132, beatgrid: [{ startSec: 0.05, bpm: 132 }] });
    const r = transitionCues([a, b, c]);
    expect(a.cues).toHaveLength(1);
    expect(r.added).toBe(6);
    const A = r.tracks.get('a')!;
    expect(A.cues.map((x) => [x.hotcue, x.startSec, x.name])).toEqual([
      [0, 0.2, undefined],
      [null, 224.2, 'SB 아웃 16마디 → Song b'],
    ]);
    const B = r.tracks.get('b')!;
    expect(B.cues.map((x) => [x.type, x.startSec, x.endSec, x.name])).toEqual([
      ['cue', 0.2, undefined, 'SB 인 ← Song a'],
      ['cue', 32.2, undefined, 'SB 앞 곡 다 빼기'],
      ['loop', 224.2, 240.2, 'SB 루프·템포 옮기기 → Song c'],
    ]);
    const C = r.tracks.get('c')!;
    expect(C.cues[0]).toMatchObject({ startSec: 0.05, name: 'SB 인 ← Song b' });
    expect(r.plans.map((p) => [p.tempo, p.bars, p.outSec, p.inSec])).toEqual([
      ['blend', 16, 224.2, 0.2],
      ['ride', 8, 224.2, 0.05],
    ]);
  });

  it('타임라인: 다음 곡은 앞 곡의 아웃 지점에서 시작', () => {
    const order = [t('a'), t('b', { camelot: '10A' }), t('c', { bpm: 132, beatgrid: [{ startSec: 0.05, bpm: 132 }] })];
    const r = transitionCues(order);
    // a: 0.2에서 시작해 224.2에서 아웃 → b는 224초에. b: 0.2 → 224.2 → c는 448초에
    expect(setTimeline(order, r.plans, 360)).toEqual([0, 224, 448]);
    // 큐를 못 넣은 곡은 길이 × 0.65
    const noBpm = [t('a', { bpm: undefined, durationSec: 400 }), t('b')];
    expect(setTimeline(noBpm, transitionCues(noBpm).plans, 360)).toEqual([0, 260]);
  });

  it('BPM 없는 곡은 건너뛰고 이유를 남긴다', () => {
    const r = transitionCues([t('a', { bpm: undefined }), t('b')]);
    expect(r.added).toBe(0);
    expect(r.plans[0].skipped).toBe('앞 곡 BPM이 없음');
  });

  it('Rekordbox XML로 내보내면 메모리 큐(이름 포함)로 다시 읽힌다', () => {
    const r = transitionCues([t('a'), t('b')]);
    const x = toRekordboxXml([{ name: 'Set', trackIds: ['a', 'b'] }], r.tracks);
    const back = parseLibraryFiles([{ name: 'o.xml', bytes: new TextEncoder().encode(x.text) }]);
    const names = back.tracks.flatMap((tr) => tr.cues.map((c) => [c.hotcue, c.name]));
    expect(names).toEqual([
      [null, 'SB 아웃 32마디 → Song b'],
      [null, 'SB 인 ← Song a'],
      [null, 'SB 앞 곡 다 빼기'],
    ]);
  });
});
