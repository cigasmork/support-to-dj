import { describe, expect, it } from 'vitest';
import { parseLibraryFiles } from '../../library';
import { sampleRekordboxXml } from '../../library/sample';
import { camelotToNoteName } from '../../library/keys';
import type { Track } from '../../library/types';
import { effectiveKey, moveTargets, relation, shiftKey, tempoFit, wrap12 } from '../camelot';
import { computeEnergies } from '../energy';
import { recommendNext, songKey } from '../recommend';

const ALL_KEYS = Array.from({ length: 24 }, (_, i) => `${(i % 12) + 1}${i < 12 ? 'A' : 'B'}`);

describe('카멜롯 이동', () => {
  it('8A 기준 이동 9종', () => {
    expect(Object.fromEntries(moveTargets('8A').map((m) => [m.move.id, m.key]))).toEqual({
      same: '8A',
      up1: '9A',
      down1: '7A',
      mode: '8B',
      diagonal: '9B',
      up2: '10A',
      down2: '6A',
      up7: '3A',
      opposite: '2A',
    });
    expect(Object.fromEntries(moveTargets('1B').map((m) => [m.move.id, m.key]))).toMatchObject({ down1: '12B', diagonal: '12A', down2: '11B' });
  });

  it('24칸 모두: 도착 키를 다시 분류하면 같은 이동이 나온다', () => {
    for (const k of ALL_KEYS) {
      for (const { move, key } of moveTargets(k)) expect(relation(k, key)?.id, `${k} → ${key}`).toBe(move.id);
    }
  });

  it('24×24 모든 쌍이 정확히 하나의 이동으로 분류되고, 충돌이 아닌 도착지는 키마다 9개', () => {
    for (const a of ALL_KEYS) {
      const nonClash = ALL_KEYS.filter((b) => relation(a, b)!.id !== 'clash');
      expect(nonClash).toHaveLength(9);
    }
  });

  it('+7 이동은 실제로 반음 위', () => {
    expect(camelotToNoteName(shiftKey('8B', 1))).toBe('Db'); // C → Db
    expect(camelotToNoteName(shiftKey('8A', -1))).toBe('Abm'); // Am → Abm
    expect(wrap12(13)).toBe(1);
    expect(wrap12(0)).toBe(12);
  });
});

describe('실효 키(키 락 없이 템포 변경)', () => {
  it('기획서 예시', () => {
    expect(effectiveKey('8A', 120, 127)).toMatchObject({ key: '3A', shift: 1 });
    expect(effectiveKey('8A', 124, 117)).toMatchObject({ key: '1A', shift: -1 });
    expect(effectiveKey('8A', 124, 126)).toMatchObject({ key: '8A', shift: 0, boundary: false });
  });

  it('반음 경계 근처는 두 키를 모두 알려준다', () => {
    // 3% ≈ 0.51반음
    const e = effectiveKey('8A', 120, 123.6);
    expect(e.boundary).toBe(true);
    expect(new Set([e.key, e.alt])).toEqual(new Set(['8A', '3A']));
  });

  it('반/두 배 템포 맞춤', () => {
    expect(tempoFit(64, 128)).toMatchObject({ ratio: 2, diffPct: 0 });
    expect(tempoFit(174, 87)).toMatchObject({ ratio: 0.5, diffPct: 0 });
    expect(tempoFit(124, 126).ratio).toBe(1);
    expect(tempoFit(124, 126).diffPct).toBeCloseTo(1.613, 2);
  });
});

function t(id: string, camelot: string | undefined, bpm: number | undefined, extra: Partial<Track> = {}): Track {
  return { id, title: id, artist: 'A', camelot, bpm, cues: [], beatgrid: [], ...extra };
}

describe('추천', () => {
  const pool = [
    t('same', '8A', 124),
    t('up1', '9A', 125),
    t('clash', '3B', 124),
    t('far', '8A', 140),
    t('double', '9A', 62),
    t('nokey', undefined, 124),
    t('nobpm', '8A', undefined),
    t('opp', '2A', 124),
    t('up2', '10A', 124),
  ];
  const cur = t('now', '8A', 124);

  it('키가 맞고 템포가 가까운 곡이 위, 충돌은 아래', () => {
    const r = recommendNext({ key: '8A', track: cur, deckBpm: 124 }, pool, undefined, { pitchRange: 6, keyLock: true });
    const ids = r.items.map((x) => x.track.id);
    expect(ids.slice(0, 3)).toEqual(['same', 'double', 'up1']);
    expect(ids.indexOf('clash')).toBeGreaterThan(ids.indexOf('up2'));
    expect(r.items.find((x) => x.track.id === 'double')!.bpm).toMatchObject({ ratio: 2, inRange: true });
    expect(r.items.find((x) => x.track.id === 'far')!.bpm!.inRange).toBe(false);
    expect(r).toMatchObject({ missingKey: 1, missingBpm: 1 });
  });

  it('BPM을 안 정하면 BPM 없는 곡도 후보', () => {
    const r = recommendNext({ key: '8A' }, pool, undefined, { pitchRange: 6, keyLock: true });
    expect(r.items.map((x) => x.track.id)).toContain('nobpm');
    expect(r.missingBpm).toBe(0);
  });

  it('플로어 상태 "빠지는 중"이면 +2/+7/반대편이 위로', () => {
    const r = recommendNext({ key: '8A', track: cur, deckBpm: 124 }, pool, undefined, { pitchRange: 6, keyLock: true, mood: 'losing' });
    expect(r.items.slice(0, 2).map((x) => x.track.id)).toEqual(['up2', 'opp']);
  });

  it('키 락을 끄면 템포 변경으로 바뀐 키로 판단한다', () => {
    // 120 BPM 9A 곡을 127에서 틀면 +1반음 → 4A로 들림: 8A와 충돌
    const pool2 = [t('a', '9A', 120), t('b', '9A', 127)];
    const lockOn = recommendNext({ key: '8A', deckBpm: 127 }, pool2, undefined, { pitchRange: 8, keyLock: true });
    expect(lockOn.items.find((x) => x.track.id === 'a')!.move.id).toBe('up1');
    const lockOff = recommendNext({ key: '8A', deckBpm: 127 }, pool2, undefined, { pitchRange: 8, keyLock: false });
    const a = lockOff.items.find((x) => x.track.id === 'a')!;
    expect(a.heard?.key).toBe('4A');
    expect(a.move.id).toBe('clash');
    expect(lockOff.items[0].track.id).toBe('b');
  });

  it('플로어 상태는 BPM 차이·재생 수보다 우선한다(화면에서 찾은 문제)', () => {
    // 같은 키 + BPM 딱 맞음 + 많이 튼 곡 vs. +2 이동 + BPM 2.4% 차이 + 안 튼 곡
    const p = [t('safe', '8A', 124, { playCount: 40 }), t('lift', '10A', 121.1)];
    const none = recommendNext({ key: '8A', deckBpm: 124 }, p, undefined, { pitchRange: 6, keyLock: true });
    expect(none.items[0].track.id).toBe('safe');
    const losing = recommendNext({ key: '8A', deckBpm: 124 }, p, undefined, { pitchRange: 6, keyLock: true, mood: 'losing' });
    expect(losing.items[0].track.id).toBe('lift');
  });

  it('"빠지는 중" 안에서는 +2가 BPM 딱 맞는 반대편(컷만)보다 위', () => {
    const p = [t('opp', '2A', 124, { playCount: 10 }), t('up2', '10A', 122.8)];
    const r = recommendNext({ key: '8A', deckBpm: 124 }, p, undefined, { pitchRange: 6, keyLock: true, mood: 'losing' });
    expect(r.items.map((x) => x.track.id)).toEqual(['up2', 'opp']);
    expect(r.items.every((x) => x.tier === 0)).toBe(true);
  });

  it('지금 곡과 같은 노래(다른 파일)는 빼고, 후보 중 같은 노래는 하나만', () => {
    const p = [
      t('x1', '8A', 124, { title: 'Song', artist: 'Kai' }),
      t('x2', '8A', 124, { title: 'Song (Original Mix)', artist: 'Kai' }),
      t('y1', '8A', 124, { title: 'Other', artist: 'Kai' }),
      t('y2', '8A', 124, { title: 'Other (Extended Mix)', artist: 'Kai', playCount: 9 }),
    ];
    const r = recommendNext({ key: '8A', track: p[0], deckBpm: 124 }, p, undefined, { pitchRange: 6, keyLock: true });
    expect(r.items.map((x) => x.track.id)).toEqual(['y2']);
    expect(songKey(p[2])).toBe(songKey(p[3]));
  });

  it('에너지 방향: "내려가기"면 에너지가 낮은 곡이 유리', () => {
    const p = [t('hi', '8A', 124, { energy: 8 }), t('lo', '8A', 124, { energy: 4 })];
    const now = t('now', '8A', 124, { energy: 6 });
    const e = computeEnergies([...p, now]);
    const r = recommendNext({ key: '8A', track: now, deckBpm: 124 }, p, e, { pitchRange: 6, keyLock: true, mood: 'calm' });
    expect(r.items[0].track.id).toBe('lo');
  });
});

describe('에너지 추정', () => {
  it('태그 우선, 없으면 장르와 BPM', () => {
    const e = computeEnergies([
      t('tag', '8A', 124, { energy: 9, genre: 'Ambient' }),
      t('techno', '8A', 132, { genre: 'Techno' }),
      t('deep', '8A', 120, { genre: 'Deep House' }),
      t('amb', '8A', 80, { genre: 'Ambient' }),
      t('nogenre', '8A', 140),
    ]);
    expect(e.get('tag')).toEqual({ value: 9, estimated: false });
    expect(e.get('techno')!.value).toBe(7);
    expect(e.get('deep')!.value).toBe(5);
    expect(e.get('amb')!.value).toBe(2);
    expect(e.get('nogenre')).toEqual({ value: 8, estimated: true });
  });
});

describe('성능', () => {
  it('2만 곡 추천이 빠르다', () => {
    const lib = parseLibraryFiles([{ name: 's.xml', bytes: new TextEncoder().encode(sampleRekordboxXml(20000)) }]);
    const energies = computeEnergies(lib.tracks);
    const cur = lib.tracks.find((x) => x.camelot && x.bpm)!;
    const t0 = performance.now();
    const r = recommendNext({ key: cur.camelot!, track: cur, deckBpm: cur.bpm }, lib.tracks, energies, { pitchRange: 6, keyLock: false, mood: 'few' });
    const ms = performance.now() - t0;
    expect(r.items.length).toBe(60);
    expect(ms).toBeLessThan(200); // 목표 50ms, 테스트 환경 여유
    console.log(`2만 곡 추천 ${ms.toFixed(1)}ms`);
  });
});

describe('성능(반복 호출)', () => {
  it('같은 라이브러리로 다시 추천하면 캐시 덕에 더 빠르다', () => {
    const lib = parseLibraryFiles([{ name: 's.xml', bytes: new TextEncoder().encode(sampleRekordboxXml(20000)) }]);
    const energies = computeEnergies(lib.tracks);
    const run = (i: number) => {
      const cur = lib.tracks[i];
      return recommendNext({ key: cur.camelot ?? '8A', track: cur, deckBpm: cur.bpm }, lib.tracks, energies, { pitchRange: 6, keyLock: false });
    };
    // 시간은 절대값이 아니라 첫 호출(캐시를 채우는 호출)과 비교한다. 전체 테스트를 함께 돌리면
    // 다른 무거운 테스트(스템·MIDI·피치 변경)가 CPU를 나눠 써서 절대 시간이 2~3배 들쭉날쭉하기 때문이다.
    const t0 = performance.now();
    run(0);
    const cold = performance.now() - t0;
    const times = [1, 2, 3, 4, 5].map((i) => {
      const t1 = performance.now();
      run(i * 100);
      return performance.now() - t1;
    });
    const median = times.sort((a, b) => a - b)[2];
    console.log(`2만 곡 추천: 첫 호출 ${cold.toFixed(1)}ms, 캐시 후 중앙값 ${median.toFixed(1)}ms`);
    expect(median).toBeLessThan(cold);
    expect(median).toBeLessThan(500); // 너무 느려지면 잡는 안전선
  });
});
