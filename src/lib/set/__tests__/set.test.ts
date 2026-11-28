import { describe, expect, it } from 'vitest';
import { relation } from '../../harmony/camelot';
import { computeEnergies } from '../../harmony/energy';
import { songKey } from '../../harmony/recommend';
import { genreFamily } from '../../genre/families';
import { parseLibraryFiles } from '../../library';
import { sampleRekordboxXml } from '../../library/sample';
import type { Track } from '../../library/types';
import { alternativesFor, buildSet } from '../build';
import { curveAt, decodePoints, encodePoints, presetPoints } from '../curve';
import { describeTransition } from '../transition';

const lib = parseLibraryFiles([{ name: 's.xml', bytes: new TextEncoder().encode(sampleRekordboxXml()) }]);
const tracks = lib.tracks;
const energies = computeEnergies(tracks);
const ids = (r: ReturnType<typeof buildSet>) => r.slots.map((s) => s.track.id);

describe('에너지 곡선', () => {
  it('프리셋 양 끝과 보간', () => {
    const p = presetPoints('build');
    expect(curveAt(p, 0)).toBeCloseTo(0.1);
    expect(curveAt(p, 1)).toBeCloseTo(1);
    expect(curveAt(p, 0.25)).toBeCloseTo(0.3);
    // 빌드업은 단조 증가
    let prev = -1;
    for (let x = 0; x <= 1.0001; x += 0.02) {
      const e = curveAt(p, x);
      expect(e).toBeGreaterThanOrEqual(prev - 1e-9);
      prev = e;
    }
  });

  it('주소용 문자열 왕복', () => {
    const p = presetPoints('journey');
    expect(encodePoints(p)).toBe('20,50,85,45,95');
    expect(decodePoints('20,50,85,45,95')).toEqual(p);
    expect(decodePoints('x,1')).toBeUndefined();
  });
});

describe('트랜지션 안내', () => {
  const t = (bpm: number, camelot: string): Track => ({ id: `${bpm}${camelot}`, title: 'x', artist: 'a', bpm, camelot, cues: [], beatgrid: [] });
  it('템포 차이별 방법', () => {
    expect(describeTransition(t(124, '8A'), t(126, '9A'))).toMatchObject({ tempo: 'blend', clash: false, bigJump: false });
    expect(describeTransition(t(128, '8A'), t(64, '8A')).tempo).toBe('double');
    expect(describeTransition(t(87, '8A'), t(174, '8A')).tempo).toBe('half');
    const ride = describeTransition(t(124, '8A'), t(140, '8A')); // 11%
    expect(ride).toMatchObject({ tempo: 'ride', bigJump: true });
    expect(ride.tempoText).toMatch(/8마디/);
    expect(describeTransition(t(124, '8A'), t(150, '8A')).tempoText).toMatch(/16마디/); // 17%
    expect(describeTransition(t(100, '8A'), t(140, '8A')).tempo).toBe('echo');
  });
  it('키 안내', () => {
    expect(describeTransition(t(124, '8A'), t(124, '3B'))).toMatchObject({ clash: true });
    expect(describeTransition(t(124, '8A'), t(124, '9A')).keyText).toBe('8A → 9A · +1 · 블렌드');
  });
});

describe('셋 만들기', () => {
  const base = { minutes: 60, curve: presetPoints('build'), energies };

  it('같은 입력과 시드면 늘 같은 결과, 시드를 바꾸면 달라진다("다시 뽑기")', () => {
    const a = buildSet(tracks, { ...base, seed: 7 });
    const b = buildSet(tracks, { ...base, seed: 7 });
    expect(ids(a)).toEqual(ids(b));
    // 시드 12개가 모두 다른 셋을 만든다(무작위 폭이 작았을 때 7과 8이 같았던 문제)
    const all = Array.from({ length: 12 }, (_, i) => ids(buildSet(tracks, { ...base, seed: i + 1 })).join(','));
    expect(new Set(all).size).toBe(12);
  });

  it('예시 라이브러리 60분 빌드업: 키 충돌 0~1, 큰 템포 점프 0, 같은 노래 두 번 없음', () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const r = buildSet(tracks, { ...base, seed });
      expect(r.slots.length).toBe(r.n);
      expect(r.slots.length).toBeGreaterThanOrEqual(10);
      expect(r.clashes).toBeLessThanOrEqual(1);
      expect(r.bigJumps).toBe(0);
      expect(new Set(r.slots.map((s) => songKey(s.track))).size).toBe(r.slots.length);
      // 빌드업이니 앞 1/3보다 뒤 1/3의 에너지·BPM이 높아야 한다
      const third = Math.floor(r.slots.length / 3);
      const avg = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
      const head = r.slots.slice(0, third);
      const tail = r.slots.slice(-third);
      expect(avg(tail.map((s) => s.energy.value))).toBeGreaterThan(avg(head.map((s) => s.energy.value)));
      expect(avg(tail.map((s) => s.track.bpm!))).toBeGreaterThan(avg(head.map((s) => s.track.bpm!)));
    }
  });

  it('빔 서치가 탐욕법보다 총비용이 작거나 같다(여러 시드 합)', () => {
    let beam = 0;
    let greedy = 0;
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      for (const curve of [presetPoints('build'), presetPoints('journey'), presetPoints('peak')]) {
        beam += buildSet(tracks, { ...base, curve, seed, beamWidth: 12 }).totalCost;
        greedy += buildSet(tracks, { ...base, curve, seed, beamWidth: 1 }).totalCost;
      }
    }
    console.log(`총비용 합: 빔 ${beam.toFixed(1)} / 탐욕법 ${greedy.toFixed(1)}`);
    expect(beam).toBeLessThan(greedy);
  });

  it('고정한 곡은 그 자리, 제외한 곡은 안 나온다', () => {
    const first = tracks.find((t) => t.bpm && t.camelot && t.bpm < 118)!;
    const last = tracks.find((t) => t.bpm && t.camelot && t.bpm > 130)!;
    const r0 = buildSet(tracks, { ...base, seed: 3 });
    const banned = r0.slots.slice(2, 5).map((s) => s.track.id);
    const r = buildSet(tracks, { ...base, seed: 3, locked: { 0: first.id, [-1]: last.id }, excluded: banned });
    expect(r.slots[0].track.id).toBe(first.id);
    expect(r.slots[0].locked).toBe(true);
    expect(r.slots[r.slots.length - 1].track.id).toBe(last.id);
    for (const b of banned) expect(ids(r)).not.toContain(b);
  });

  it('플레이리스트 안에서만', () => {
    const pl = lib.playlists.find((p) => p.name === 'New Arrivals')!;
    const r = buildSet(tracks, { ...base, minutes: 30, poolIds: pl.trackIds });
    expect(r.slots.length).toBeGreaterThan(3);
    for (const s of r.slots) expect(pl.trackIds).toContain(s.track.id);
  });

  it('장르 여정: 앞은 딥 하우스, 뒤는 테크노', () => {
    const r = buildSet(tracks, { ...base, minutes: 90, families: ['deep-house', 'techno'], seed: 2 });
    const fam = (s: (typeof r.slots)[number]) => genreFamily(s.track.genre)?.id;
    const half = Math.floor(r.slots.length / 2);
    expect(r.slots.slice(0, half).every((s) => fam(s) === 'deep-house')).toBe(true);
    // 구간이 바뀌는 첫 자리는 다리 곡(앞 장르)일 수 있다
    expect(r.slots.slice(half + 1).every((s) => fam(s) === 'techno')).toBe(true);
    expect(r.bpmRanges[1][0]).toBeGreaterThan(r.bpmRanges[0][0]);
  });

  it('바꾸기 후보: 셋에 없는 곡, 앞뒤와 잘 맞는 순', () => {
    const r = buildSet(tracks, { ...base, seed: 4 });
    const alts = alternativesFor(tracks, r, 3, { energies });
    expect(alts).toHaveLength(5);
    const inSet = new Set(r.slots.map((s) => songKey(s.track)));
    for (const a of alts) expect(inSet.has(songKey(a.track))).toBe(false);
    const prev = r.slots[2].track;
    expect(relation(prev.camelot, alts[0].track.camelot)!.cost).toBeLessThanOrEqual(1.5);
  });

  it('곡이 모자라면 안내', () => {
    const r = buildSet(tracks.slice(0, 6), { ...base, minutes: 120 });
    expect(r.warnings.join()).toMatch(/곡뿐이라/);
    expect(buildSet([], base).warnings[0]).toMatch(/2곡보다 적어서/);
  });
});

describe('성능', () => {
  it('2만 곡 · 120분', () => {
    const big = parseLibraryFiles([{ name: 'b.xml', bytes: new TextEncoder().encode(sampleRekordboxXml(20000)) }]).tracks;
    const e = computeEnergies(big);
    const r = buildSet(big, { minutes: 120, curve: presetPoints('journey'), energies: e, seed: 1 });
    console.log(`2만 곡 120분 셋: ${r.slots.length}곡, ${r.ms}ms, 충돌 ${r.clashes}, 큰 점프 ${r.bigJumps}`);
    expect(r.slots.length).toBe(r.n);
    expect(r.ms).toBeLessThan(1000);
  });
});
