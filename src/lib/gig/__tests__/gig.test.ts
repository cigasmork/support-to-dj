import { describe, expect, it } from 'vitest';
import { genreFamily, normalizeGenre } from '../../genre/families';
import { parseLibraryFiles } from '../../library';
import { sampleRekordboxXml } from '../../library/sample';
import type { Track } from '../../library/types';
import {
  checkBpmFlow,
  checkBpmOctave,
  checkDuplicates,
  checkForgotten,
  checkLowBitrate,
  checkMetadata,
  checkNoBeatgrid,
  checkNoBpm,
  checkNoCues,
  checkNoKey,
  checkSuspect320,
  CHECK_ORDER,
  duplicateKey,
  findDuplicates,
  median,
  runChecks,
  type CheckContext,
} from '../checks';
import { scoreReport } from '../score';

let n = 0;
function t(p: Partial<Track> = {}): Track {
  n++;
  return {
    id: p.id ?? `t${n}`,
    title: `Song ${n}`,
    artist: 'Artist',
    genre: 'Tech House',
    bpm: 126,
    camelot: '8A',
    fileType: 'mp3',
    bitrateKbps: 320,
    durationSec: 300,
    fileSizeBytes: 300 * 320 * 125,
    cues: [],
    beatgrid: [{ startSec: 0.1, bpm: p.bpm ?? 126 }],
    ...p,
  };
}
const hot = (k: number) => Array.from({ length: k }, (_, i) => ({ type: 'cue' as const, hotcue: i, startSec: i * 10 }));
const ctx = (p: Partial<CheckContext> = {}): CheckContext => ({
  scope: 'library',
  platform: 'rekordbox',
  now: new Date('2026-11-28'),
  libraryBpmMedian: 126,
  hasPlayCounts: true,
  ...p,
});

describe('장르 정규화', () => {
  it('표기가 달라도 같은 장르군', () => {
    for (const g of ['Tech House', 'tech-house', 'TECH_HOUSE', 'Techhouse']) expect(genreFamily(g)?.id).toBe('tech-house');
    for (const g of ['Drum & Bass', 'Drum and Bass', "Drum 'n' Bass", 'DnB', 'D&B']) expect(genreFamily(g)?.id).toBe('dnb');
    expect(genreFamily('Deep-House')?.id).toBe('deep-house');
    expect(genreFamily('Melodic House & Techno')?.id).toBe('techno');
    expect(genreFamily('Hip-Hop')?.id).toBe('hip-hop');
    expect(genreFamily('Ambient')?.slow).toBe(true);
    expect(genreFamily('Polka')).toBeUndefined();
    expect(genreFamily(undefined)).toBeUndefined();
    expect(normalizeGenre('Électro  / Pop')).toBe('electro pop');
  });
});

describe('1. 낮은 비트레이트', () => {
  it('경계값: 255 심각, 256·319 주의, 320 통과, 무손실 제외', () => {
    const list = [255, 256, 319, 320].map((br) => t({ id: `b${br}`, bitrateKbps: br }));
    list.push(t({ id: 'wav', fileType: 'wav', bitrateKbps: 128 }), t({ id: 'alac', fileType: 'm4a', bitrateKbps: 900 }), t({ id: 'aac', fileType: 'm4a', bitrateKbps: 256 }));
    const r = Object.fromEntries(checkLowBitrate(list).map((i) => [i.trackId, i.severity]));
    expect(r).toEqual({ b255: 'critical', b256: 'warn', b319: 'warn', aac: 'warn' });
  });
  it('비트레이트를 모르면 넘어간다', () => {
    expect(checkLowBitrate([t({ bitrateKbps: undefined })])).toEqual([]);
  });
});

describe('2. 의심스러운 320', () => {
  it('크기로 계산한 값이 20% 넘게 낮을 때만', () => {
    const real = (kbps: number, id: string) => t({ id, fileSizeBytes: 300 * kbps * 125 });
    const ids = checkSuspect320([real(320, 'ok'), real(257, 'edge'), real(255, 'low'), real(128, 'fake'), t({ id: 'nosize', fileSizeBytes: undefined })]).map((i) => i.trackId);
    expect(ids).toEqual(['low', 'fake']);
  });
  it('320 미만 태그나 무손실은 보지 않는다', () => {
    expect(checkSuspect320([t({ bitrateKbps: 256, fileSizeBytes: 1000 }), t({ fileType: 'wav', bitrateKbps: 1411, fileSizeBytes: 1000 })])).toEqual([]);
  });
});

describe('3·4. 키·BPM 없음', () => {
  it('없는 곡만', () => {
    expect(checkNoKey([t(), t({ id: 'nk', camelot: undefined })]).map((i) => i.trackId)).toEqual(['nk']);
    expect(checkNoKey([t({ camelot: undefined, keyRaw: 'Xyz' })])[0].detail).toContain('Xyz');
    const nb = checkNoBpm([t(), t({ id: 'nb', bpm: undefined }), t({ id: 'zero', bpm: 0 })]);
    expect(nb.map((i) => i.trackId)).toEqual(['nb', 'zero']);
    expect(nb[0].severity).toBe('critical');
  });
});

describe('5. BPM 두 배/절반', () => {
  it('장르 범위 밖인데 ×2/÷2면 범위 안', () => {
    const list = [
      t({ id: 'ok', bpm: 126 }),
      t({ id: 'half', bpm: 63 }),
      t({ id: 'double', genre: 'Deep House', bpm: 244 }),
      t({ id: 'dnb-half', genre: 'Drum & Bass', bpm: 87 }),
      t({ id: 'dnb-ok', genre: 'DnB', bpm: 174 }),
      t({ id: 'weird', bpm: 90 }), // ×2 = 180, 범위 밖 → 표시 안 함
      t({ id: 'amb', genre: 'Ambient', bpm: 60 }),
    ];
    const r = checkBpmOctave(list, { libraryBpmMedian: 126 });
    expect(r.map((i) => i.trackId)).toEqual(['half', 'double', 'dnb-half']);
    expect(r[0].detail).toContain('63 → 126');
  });
  it('장르가 없으면 라이브러리 중앙값 ±8', () => {
    const list = [t({ id: 'a', genre: undefined, bpm: 62 }), t({ id: 'b', genre: undefined, bpm: 55 }), t({ id: 'c', genre: undefined, bpm: 120 }), t({ id: 'd', genre: 'Polka', bpm: 250 })];
    expect(checkBpmOctave(list, { libraryBpmMedian: 126 }).map((i) => i.trackId)).toEqual(['a', 'd']);
    expect(checkBpmOctave(list, { libraryBpmMedian: undefined })).toEqual([]);
  });
});

describe('6. 중복', () => {
  it('정규화: 기본 믹스 표기, feat., 문장부호, 아티스트 순서', () => {
    const k = duplicateKey({ artist: 'Mara Kell', title: 'Copper Harbour' });
    expect(duplicateKey({ artist: 'mara kell', title: 'Copper Harbour (Original Mix)' })).toBe(k);
    expect(duplicateKey({ artist: 'Mara Kell', title: 'Copper Harbour (Extended Mix)' })).toBe(k);
    expect(duplicateKey({ artist: 'Mara Kell feat. Siv', title: 'Copper Harbour' })).toBe(k);
    expect(duplicateKey({ artist: 'Mara Kell', title: 'Copper Harbour ft. Siv' })).toBe(k);
    expect(duplicateKey({ artist: 'Mara Kell', title: 'Copper Harbour', mix: 'Extended Mix' })).toBe(k);
    expect(duplicateKey({ artist: 'Mara Kell', title: "Copper Harbour!" })).toBe(k);
    expect(duplicateKey({ artist: 'Siv & Mara Kell', title: 'X' })).toBe(duplicateKey({ artist: 'Mara Kell, Siv', title: 'X' }));
    // 리믹스는 다른 곡
    expect(duplicateKey({ artist: 'Mara Kell', title: 'Copper Harbour (Siv Remix)' })).not.toBe(k);
    expect(duplicateKey({ artist: 'Mara Kell', title: 'Copper Harbour', mix: 'Dub Mix' })).not.toBe(k);
    expect(duplicateKey({ artist: '', title: 'Copper Harbour' })).toBeUndefined();
  });
  it('남길 파일: 무손실 → 비트레이트 → 핫큐 → 재생 수', () => {
    const base = { artist: 'A', title: 'Song' };
    const keep = (list: Track[]) => findDuplicates(list)[0].keepId;
    expect(keep([t({ ...base, id: 'mp3', playCount: 50 }), t({ ...base, id: 'wav', fileType: 'wav', bitrateKbps: 1411 })])).toBe('wav');
    expect(keep([t({ ...base, id: 'low', bitrateKbps: 192, cues: hot(8) }), t({ ...base, id: 'hi' })])).toBe('hi');
    expect(keep([t({ ...base, id: 'c1', cues: hot(1), playCount: 99 }), t({ ...base, id: 'c4', cues: hot(4) })])).toBe('c4');
    expect(keep([t({ ...base, id: 'p1', playCount: 1 }), t({ ...base, id: 'p9', playCount: 9 })])).toBe('p9');
  });
  it('이슈: 그룹마다 남길 곡 하나 + 지울 후보', () => {
    const r = checkDuplicates([t({ id: 'x', artist: 'A', title: 'S' }), t({ id: 'y', artist: 'A', title: 'S (Original Mix)', playCount: 3 }), t({ id: 'z', artist: 'B', title: 'S' })]);
    expect(r.map((i) => [i.trackId, i.keep])).toEqual([
      ['y', true],
      ['x', false],
    ]);
    expect(r.every((i) => i.severity === 'tidy')).toBe(true);
  });
});

describe('7~10, 흐름', () => {
  it('핫큐 없음: 메모리 큐만 있어도 표시', () => {
    const r = checkNoCues([t({ id: 'none' }), t({ id: 'mem', cues: [{ type: 'cue', hotcue: null, startSec: 1 }] }), t({ id: 'ok', cues: hot(1) })]);
    expect(r.map((i) => i.trackId)).toEqual(['none', 'mem']);
  });
  it('정보 부족', () => {
    const r = checkMetadata([
      t({ id: 'ok', title: '99 Problems' }),
      t({ id: 'noart', artist: '' }),
      t({ id: 'file', title: 'Track 07' }),
      t({ id: 'num', title: '01 - intro' }),
      t({ id: 'ext', title: 'mix_final_v2' }),
      t({ id: 'nogenre', genre: undefined }),
    ]);
    expect(r.map((i) => i.trackId)).toEqual(['noart', 'file', 'num', 'ext', 'nogenre']);
  });
  it('비트그리드 없음은 Rekordbox·Traktor만', () => {
    const list = [t({ id: 'g' }), t({ id: 'nog', beatgrid: [] })];
    expect(checkNoBeatgrid(list, { platform: 'rekordbox' }).map((i) => i.trackId)).toEqual(['nog']);
    expect(checkNoBeatgrid(list, { platform: 'traktor' })).toHaveLength(1);
    expect(checkNoBeatgrid(list, { platform: 'serato' })).toEqual([]);
  });
  it('잊힌 곡: 핫큐 3+ 또는 별 4+, 재생 1회 이하, 6개월 넘음', () => {
    const old = '2026-04-01';
    const r = checkForgotten(
      [
        t({ id: 'cues', cues: hot(3), playCount: 1, dateAdded: old }),
        t({ id: 'star', rating: 4, playCount: 0, dateAdded: old }),
        t({ id: 'played', rating: 5, playCount: 2, dateAdded: old }),
        t({ id: 'new', rating: 5, playCount: 0, dateAdded: '2026-09-01' }),
        t({ id: 'meh', cues: hot(2), rating: 3, playCount: 0, dateAdded: old }),
      ],
      { now: new Date('2026-11-28'), hasPlayCounts: true },
    );
    expect(r.map((i) => i.trackId)).toEqual(['cues', 'star']);
    expect(checkForgotten([t({ rating: 5, dateAdded: old })], { now: new Date('2026-11-28'), hasPlayCounts: false })).toEqual([]);
  });
  it('BPM 흐름: 8% 넘게 차이나고 반/두 배도 아닌 곳', () => {
    const r = checkBpmFlow([t({ bpm: 124 }), t({ id: 'b', bpm: 126 }), t({ id: 'c', bpm: 63 }), t({ id: 'd', bpm: 140 }), t({ id: 'e', bpm: 150 })]);
    expect(r.map((i) => i.trackId)).toEqual(['d']);
  });
});

describe('점수와 실행', () => {
  it('준비도 = 문제없는 곡 비율, 정리·추천·흐름은 빼고, 고쳤음은 뺀다', () => {
    const list = [t({ id: 'a' }), t({ id: 'b', bitrateKbps: 192 }), t({ id: 'c', camelot: undefined }), t({ id: 'd', genre: undefined })];
    const issues = runChecks(list, ctx());
    expect(scoreReport(4, issues, new Set()).readiness).toBe(50);
    expect(scoreReport(4, issues, new Set(['noKey:c'])).readiness).toBe(75);
    expect(scoreReport(0, [], new Set()).readiness).toBe(100);
  });
  it('플레이리스트 점검에서만 핫큐·흐름, 같은 곡이 두 번 있어도 한 번만 점검', () => {
    const a = t({ id: 'a', bpm: 124 });
    const b = t({ id: 'b', bpm: 140, cues: hot(2) });
    const lib = runChecks([a, b], ctx());
    expect(lib.some((i) => i.check === 'noCues' || i.check === 'bpmFlow')).toBe(false);
    const pl = runChecks([a, b, a], ctx({ scope: 'playlist' }));
    expect(pl.filter((i) => i.check === 'noCues').map((i) => i.trackId)).toEqual(['a']);
    expect(pl.filter((i) => i.check === 'bpmFlow')).toHaveLength(2);
  });
  it('예시 라이브러리에서 항목마다 최소 1건씩 잡힌다', () => {
    const lib = parseLibraryFiles([{ name: 's.xml', bytes: new TextEncoder().encode(sampleRekordboxXml()) }]);
    const base = { platform: lib.platform, now: new Date('2026-11-28'), libraryBpmMedian: median(lib.tracks.map((x) => x.bpm!).filter(Boolean)), hasPlayCounts: true };
    const all = runChecks(lib.tracks, { ...base, scope: 'library' });
    const peak = lib.playlists.find((p) => p.name === 'Peak Time')!;
    const byId = new Map(lib.tracks.map((x) => [x.id, x]));
    const pl = runChecks(peak.trackIds.map((id) => byId.get(id)!), { ...base, scope: 'playlist' });
    const hit = new Set([...all, ...pl].map((i) => i.check));
    expect(CHECK_ORDER.filter((c) => !hit.has(c))).toEqual([]);
  });
  it('2만 곡 점검이 1초 안에 끝난다', () => {
    const lib = parseLibraryFiles([{ name: 's.xml', bytes: new TextEncoder().encode(sampleRekordboxXml(20000)) }]);
    const t0 = performance.now();
    const issues = runChecks(lib.tracks, ctx({ libraryBpmMedian: 125 }));
    scoreReport(lib.tracks.length, issues, new Set());
    const ms = performance.now() - t0;
    console.log(`2만 곡 Gig check ${ms.toFixed(0)}ms, 이슈 ${issues.length}개`);
    expect(ms).toBeLessThan(1000);
  });
});
