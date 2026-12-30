import { describe, expect, it } from 'vitest';
import { beatsBetween } from '../../audio/wave-draw';
import { waveform3 } from '../../audio/waveform';
import { addedByYear, bpmHistogram } from '../../library/charts';
import { sampleWave } from '../../library/sample-wave';
import { matchFiles } from '../../library/serato-merge';
import type { Track } from '../../library/types';
import { sameLength, waveKey } from '../media';

const track = (p: Partial<Track>): Track => ({ id: '1', title: 'T', artist: 'A', cues: [], beatgrid: [], ...p });

describe('곡과 파형 잇기', () => {
  it('저장 이름은 경로로 정해지고 경로를 드러내지 않는다', () => {
    const a = waveKey(track({ id: '1', location: '/Users/me/a.mp3' }));
    expect(waveKey(track({ id: '9', location: '/Users/me/a.mp3' }))).toBe(a);
    expect(waveKey(track({ location: '/Users/me/b.mp3' }))).not.toBe(a);
    expect(a).not.toContain('me');
    const keys = new Set(Array.from({ length: 20000 }, (_, i) => waveKey(track({ location: `/m/${i}.mp3` }))));
    expect(keys.size).toBe(20000);
  });
  it('이름이 같아도 길이가 다르면 다른 곡으로 본다', () => {
    expect(sameLength(track({ durationSec: 360 }), 361.5)).toBe(true);
    expect(sameLength(track({ durationSec: 360 }), 240)).toBe(false);
    expect(sameLength(track({}), 240)).toBe(true);
  });
  it('파일 손잡이처럼 경로만 있는 목록도 곡과 맞춘다', () => {
    const m = matchFiles([track({ location: '/Music/x/a.mp3' })], [{ path: 'y/a.mp3', n: 1 }, { path: 'x/a.mp3', n: 2 }]);
    expect(m.get('1')?.n).toBe(2);
  });
});

describe('파형', () => {
  it('저음과 고음을 다른 띠로, 소리가 난 자리에 그린다', () => {
    const fs = 22050;
    const x = new Float32Array(fs * 4);
    for (let i = 0; i < fs; i++) x[i] = 0.8 * Math.sin((2 * Math.PI * 60 * i) / fs);
    for (let i = fs * 2; i < fs * 3; i++) x[i] = 0.8 * Math.sin((2 * Math.PI * 8000 * i) / fs);
    const w = waveform3(x, fs, 400);
    expect(w.low[50]).toBeGreaterThan(200);
    expect(w.high[50]).toBeLessThan(20);
    expect(w.high[250]).toBeGreaterThan(120);
    expect(w.low[250]).toBeLessThan(20);
    expect(w.low[150] + w.mid[150] + w.high[150]).toBeLessThan(5);
  });
  it('예시 파형은 늘 같고 곡마다 다르며 끝에서 잦아든다', () => {
    const t = track({ bpm: 124, durationSec: 360 });
    const a = sampleWave(t);
    expect(sampleWave(t)).toEqual(a);
    expect(sampleWave({ ...t, id: '2' }).low).not.toEqual(a.low);
    expect(a.low[1199]).toBeLessThan(20);
    expect(a.cols * a.secPerCol).toBeCloseTo(360);
  });
  it('박 위치: 첫 박 번호와 템포 변화를 따른다', () => {
    const b = beatsBetween([{ startSec: 0.5, bpm: 120, beatInBar: 3 }], 0, 3);
    expect(b.map((x) => x.sec)).toEqual([0, 0.5, 1, 1.5, 2, 2.5, 3]);
    expect(b.filter((x) => x.bar).map((x) => x.sec)).toEqual([1.5]);
    const two = beatsBetween([{ startSec: 0, bpm: 120 }, { startSec: 2, bpm: 60 }], 0, 4);
    expect(two.map((x) => x.sec)).toEqual([0, 0.5, 1, 1.5, 2, 3, 4]);
    expect(beatsBetween([{ startSec: 0, bpm: 0 }], 0, 4)).toEqual([]);
  });
});

describe('통계 그래프 값', () => {
  it('BPM 분포에서 모든 곡을 한 번씩 센다', () => {
    const ts = [...Array.from({ length: 100 }, (_, i) => track({ bpm: 118 + (i % 12) + 0.5 })), track({ bpm: 63 }), track({ bpm: 244 }), track({})];
    const h = bpmHistogram(ts);
    expect(h.bins[0].from).toBe(118);
    expect([h.below, h.above]).toEqual([1, 1]);
    expect(h.bins.reduce((a, b) => a + b.count, 0) + h.below + h.above).toBe(102);
    expect(bpmHistogram([])).toEqual({ bins: [], below: 0, above: 0 });
    expect(bpmHistogram([track({ bpm: 124 })]).bins).toEqual([{ from: 124, to: 125, count: 1 }]);
    expect(bpmHistogram(Array.from({ length: 200 }, (_, i) => track({ bpm: 60 + i / 2 }))).bins.length).toBeLessThanOrEqual(24);
  });
  it('추가한 해 사이의 빈 해도 0으로 넣는다', () => {
    expect(addedByYear([track({ dateAdded: '2020-01-02' }), track({ dateAdded: '2022-05-01' }), track({})])).toEqual([
      { year: 2020, count: 1 },
      { year: 2021, count: 0 },
      { year: 2022, count: 1 },
    ]);
  });
});
