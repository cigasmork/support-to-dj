import { describe, expect, it } from 'vitest';
import { parseLibraryFiles } from '../../library';
import { sampleRekordboxXml } from '../../library/sample';
import type { ParsedLibrary, Track } from '../../library/types';
import { autoCrates, CAMELOT_ORDER, describeRule, evalCrate, makeContext, type CrateDef, type Rule } from '../index';
import { buildExport, type ExportJob } from '../../export/formats';

const NOW = Date.parse('2026-11-28T12:00:00Z');
const t = (id: string, p: Partial<Track> = {}): Track => ({ id, title: `T${id}`, artist: 'A', cues: [], beatgrid: [], location: `/m/${id}.mp3`, ...p });
const lib = (tracks: Track[], playlists: ParsedLibrary['playlists'] = []): ParsedLibrary =>
  ({ platform: 'rekordbox', tracks, playlists }) as unknown as ParsedLibrary;

const tracks = [
  t('1', { genre: 'Tech House', bpm: 126, camelot: '8A', playCount: 12, rating: 5, dateAdded: '2026-11-20', lastPlayed: '2026-11-25', fileType: 'mp3', bitrateKbps: 320, cues: [{ type: 'cue', hotcue: 0, startSec: 1 }] }),
  t('2', { genre: 'Deep House', bpm: 120, camelot: '9A', playCount: 0, rating: 4, dateAdded: '2024-01-01', fileType: 'wav', bitrateKbps: 1411, label: 'Ninja Tune' }),
  t('3', { genre: 'Techno', bpm: 132, camelot: '8B', playCount: 3, rating: 4, dateAdded: '2025-06-01', lastPlayed: '2025-01-01', fileType: 'mp3', bitrateKbps: 192, comment: 'Energy 9' , energy: 9 }),
  t('4', { genre: '', bpm: undefined, playCount: 1, fileType: 'flac', dateAdded: '2026-10-15', title: 'T4 Ambient (Edit)' }),
];
const L = lib(tracks, [{ id: 'p1', name: 'Friday', path: [], trackIds: ['2', '3'] } as never]);
const ctx = makeContext(L, NOW);
const ids = (rules: Rule[], extra: Partial<CrateDef> = {}) =>
  evalCrate({ id: 'x', name: 'x', match: 'all', rules, sort: 'title', ...extra }, tracks, ctx).map((x) => x.id);

describe('규칙', () => {
  it('장르군·장르 태그', () => {
    expect(ids([{ field: 'family', op: 'is', list: ['tech-house', 'techno'] }])).toEqual(['1', '3']);
    expect(ids([{ field: 'family', op: 'is', list: ['none'] }])).toEqual(['4']);
    expect(ids([{ field: 'family', op: 'not', list: ['techno'] }])).toEqual(['1', '2', '4']);
    expect(ids([{ field: 'genre', op: 'contains', text: 'house' }])).toEqual(['1', '2']);
    expect(ids([{ field: 'genre', op: 'contains', text: 'deep, techno' }])).toEqual(['2', '3']);
  });

  it('숫자 범위: 값이 없는 곡은 빠진다', () => {
    expect(ids([{ field: 'bpm', op: 'between', min: 122, max: 132 }])).toEqual(['1', '3']);
    expect(ids([{ field: 'bpm', op: 'between', max: 121 }])).toEqual(['2']);
    expect(ids([{ field: 'rating', op: 'between', min: 4 }])).toEqual(['1', '2', '3']);
    expect(ids([{ field: 'bitrate', op: 'between', min: 320 }])).toEqual(['1', '2']);
    expect(ids([{ field: 'energy', op: 'between', min: 8.5 }])).toEqual(['3']);
  });

  it('키', () => {
    expect(ids([{ field: 'key', op: 'is', list: ['8A', '8B'] }])).toEqual(['1', '3']);
    // 키가 없는 곡은 "아님"에도 들지 않는다
    expect(ids([{ field: 'key', op: 'not', list: ['8A'] }])).toEqual(['2', '3']);
  });

  it('추가한 날·마지막 재생', () => {
    expect(ids([{ field: 'added', op: 'within', days: 60 }])).toEqual(['1', '4']);
    expect(ids([{ field: 'added', op: 'olderThan', days: 365 }])).toEqual(['2', '3']);
    expect(ids([{ field: 'played', op: 'within', days: 30 }])).toEqual(['1']);
    expect(ids([{ field: 'played', op: 'never' }])).toEqual(['2']);
    expect(ids([{ field: 'played', op: 'olderThan', days: 180 }])).toEqual(['2', '3', '4']);
  });

  it('형식·핫큐·플레이리스트·글자', () => {
    expect(ids([{ field: 'format', op: 'lossless' }])).toEqual(['2', '4']);
    expect(ids([{ field: 'format', op: 'lossy' }])).toEqual(['1', '3']);
    expect(ids([{ field: 'cues', op: 'has' }])).toEqual(['1']);
    expect(ids([{ field: 'playlist', op: 'is', list: ['p1'] }])).toEqual(['2', '3']);
    expect(ids([{ field: 'playlist', op: 'not', list: ['p1'] }])).toEqual(['1', '4']);
    expect(ids([{ field: 'text', op: 'contains', text: 'ninja', where: 'label' }])).toEqual(['2']);
    expect(ids([{ field: 'text', op: 'contains', text: 'edit', where: 'title' }])).toEqual(['4']);
    expect(ids([{ field: 'text', op: 'notContains', text: 'edit' }])).toEqual(['1', '2', '3']);
  });

  it('모두/하나라도, 정렬, 개수 제한, 규칙 없음', () => {
    const r: Rule[] = [
      { field: 'family', op: 'is', list: ['deep-house'] },
      { field: 'bpm', op: 'between', min: 130 },
    ];
    expect(ids(r)).toEqual([]);
    expect(ids(r, { match: 'any' })).toEqual(['2', '3']);
    expect(ids([{ field: 'rating', op: 'between', min: 0 }], { sort: 'bpm' })).toEqual(['2', '1', '3', '4']);
    expect(ids([{ field: 'rating', op: 'between', min: 0 }], { sort: 'plays', desc: true, limit: 2 })).toEqual(['1', '3']);
    expect(ids([{ field: 'rating', op: 'between', min: 0 }], { sort: 'key' })).toEqual(['1', '3', '2', '4']);
    expect(ids([])).toEqual([]);
  });

  it('규칙 설명', () => {
    expect(describeRule({ field: 'bpm', op: 'between', min: 120, max: 128 })).toBe('BPM 120~128');
    expect(describeRule({ field: 'family', op: 'is', list: ['techno', 'none'] })).toBe('장르군 = 테크노, 장르 없음');
    expect(describeRule({ field: 'playlist', op: 'is', list: ['p1'] }, L)).toBe('이 플레이리스트에 있음: Friday');
    expect(describeRule({ field: 'played', op: 'never' })).toBe('한 번도 안 튼 곡');
  });
});

describe('자동 크레이트와 내보내기', () => {
  const sample = parseLibraryFiles([{ name: 's.xml', bytes: new TextEncoder().encode(sampleRekordboxXml()) }]);
  const sctx = makeContext(sample, NOW);
  const autos = autoCrates(sample, sctx);

  it('묶음마다 크레이트가 생기고, 3곡 미만은 뺀다', () => {
    const groups = new Set(autos.map((a) => a.def.group));
    for (const g of ['장르', '템포', '에너지', '재생 기록', '파일', '키']) expect(groups, g).toContain(g);
    expect(autos.every((a) => a.tracks.length >= 3)).toBe(true);
    // 장르군은 모든 곡을 정확히 한 번씩 나눈다(3곡 미만 묶음 제외분만큼만 빠짐)
    const famTotal = autos.filter((a) => a.def.group === '장르').reduce((s, a) => s + a.tracks.length, 0);
    expect(famTotal).toBeLessThanOrEqual(sample.tracks.length);
    expect(famTotal).toBeGreaterThan(sample.tracks.length * 0.9);
    const heavy = autos.find((a) => a.def.id === 'auto:plays:heavy')!;
    expect(heavy.tracks).toHaveLength(50);
    expect(heavy.tracks[0].playCount).toBeGreaterThanOrEqual(heavy.tracks[49].playCount!);
    expect(CAMELOT_ORDER.slice(0, 3)).toEqual(['1A', '1B', '2A']);
  });

  it('ZIP과 폴더 있는 Rekordbox XML', () => {
    const picks = autos.filter((a) => a.def.group === '에너지' || a.def.id === 'auto:format:lossless');
    const all = new Map(sample.tracks.map((x) => [x.id, x]));
    const job = (extra: { name: string; trackIds: string[]; path?: string[] }[] = []): ExportJob => ({
      baseName: 'smart-crates',
      playlists: [...picks.map((a) => ({ name: a.def.name, trackIds: a.tracks.map((x) => x.id), path: [a.def.group!] })), ...extra],
      tracks: all,
      sourcePlatform: 'rekordbox',
      folder: 'Smart crates',
    });
    const outs = picks.map((a) => ({ group: a.def.group }));
    const first = job().playlists[0];
    const z = buildExport('m3u8', job([{ ...first }]));
    const text = new TextDecoder().decode(z.data as Uint8Array);
    expect(text).toContain('에너지/');
    expect(text).toContain(' (2).m3u8');

    const x = { text: buildExport('rekordbox', job()).data as string };
    const back = parseLibraryFiles([{ name: 'o.xml', bytes: new TextEncoder().encode(x.text) }]);
    expect(back.playlists).toHaveLength(outs.length);
    const energy = back.playlists.filter((p) => p.path.join('/') === 'Smart crates/에너지');
    expect(energy.length).toBe(outs.filter((o) => o.group === '에너지').length);
    expect(back.playlists.find((p) => p.name === '무손실 파일만')!.path).toEqual(['Smart crates', '파일']);
  });

  it('2만 곡에서 자동 크레이트 전체가 1초 안에', () => {
    const big = parseLibraryFiles([{ name: 'b.xml', bytes: new TextEncoder().encode(sampleRekordboxXml(20000)) }]);
    const t0 = performance.now();
    const a = autoCrates(big, makeContext(big, NOW));
    expect(a.length).toBeGreaterThan(30);
    expect(performance.now() - t0).toBeLessThan(1000);
  });
});
