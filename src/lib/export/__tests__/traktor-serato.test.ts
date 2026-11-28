import { describe, expect, it } from 'vitest';
import { parseLibraryFiles } from '../../library';
import { parseSeratoCrate, crateName } from '../../library/parsers/serato';
import { sampleRekordboxXml } from '../../library/sample';
import type { Track } from '../../library/types';
import { buildExport } from '../formats';
import { crateFileName, seratoCratePath, toSeratoCrate } from '../serato';
import { toTraktorNml, traktorKeyValue, traktorLocation } from '../traktor';
import { camelotFromTraktorValue } from '../../library/keys';

const enc = (s: string) => new TextEncoder().encode(s);
const t = (id: string, p: Partial<Track> = {}): Track => ({ id, title: 'T', artist: 'A', cues: [], beatgrid: [], ...p });

describe('Traktor 경로·키', () => {
  it('윈도우·macOS·외장 드라이브', () => {
    expect(traktorLocation('D:/Music/House/a b.mp3')).toEqual({ VOLUME: 'D:', DIR: '/:Music/:House/:', FILE: 'a b.mp3' });
    expect(traktorLocation('C:\\Users\\me\\x.wav')).toEqual({ VOLUME: 'C:', DIR: '/:Users/:me/:', FILE: 'x.wav' });
    expect(traktorLocation('/Users/me/Music/x.mp3')).toEqual({ VOLUME: 'Macintosh HD', DIR: '/:Users/:me/:Music/:', FILE: 'x.mp3' });
    expect(traktorLocation('/Users/me/x.mp3', undefined, 'SSD')).toMatchObject({ VOLUME: 'SSD' });
    expect(traktorLocation('/Volumes/USB/Music/x.mp3')).toEqual({ VOLUME: 'USB', DIR: '/:Music/:', FILE: 'x.mp3' });
    // Traktor에서 읽은 볼륨 이름이 있으면 그걸 쓴다
    expect(traktorLocation('/Users/me/x.mp3', 'Main SSD')).toMatchObject({ VOLUME: 'Main SSD' });
  });

  it('24개 키가 모두 왕복한다', () => {
    for (let v = 0; v < 24; v++) {
      const c = camelotFromTraktorValue(v)!;
      expect(traktorKeyValue(c), c).toBe(v);
    }
    expect(traktorKeyValue(undefined)).toBeUndefined();
  });
});

describe('Traktor NML 왕복', () => {
  const lib = parseLibraryFiles([{ name: 's.xml', bytes: enc(sampleRekordboxXml(40)) }]);
  const ids = lib.tracks.slice(0, 15).map((x) => x.id);

  it('곡 정보·큐·그리드·키·플레이리스트 폴더가 다시 읽힌다', () => {
    const r = toTraktorNml(
      [
        { name: 'Peak & "Late"', trackIds: ids.slice(0, 10) },
        { name: 'Warmup', trackIds: ids.slice(5, 15), path: ['Sets'] },
      ],
      lib.tracks,
      { folder: 'Crate reader' },
    );
    expect(r.written).toBe(15);
    expect(r.defaultVolume).toBe(15);
    const back = parseLibraryFiles([{ name: 'out.nml', bytes: enc(r.text) }]);
    expect(back.platform).toBe('traktor');
    expect(back.tracks).toHaveLength(15);
    expect(back.playlists.map((p) => [p.path.join('/'), p.name, p.trackIds.length])).toEqual([
      ['Crate reader', 'Peak & "Late"', 10],
      ['Crate reader/Sets', 'Warmup', 10],
    ]);
    for (let i = 0; i < 15; i++) {
      const a = lib.tracks[i];
      const b = back.tracks[i];
      expect(b, a.title).toMatchObject({
        title: a.title,
        artist: a.artist,
        genre: a.genre,
        label: a.label,
        bpm: a.bpm,
        camelot: a.camelot,
        rating: a.rating,
        playCount: a.playCount,
        dateAdded: a.dateAdded,
        location: a.location,
        fileType: a.fileType,
        bitrateKbps: a.bitrateKbps,
        volume: 'Macintosh HD',
      });
      expect(b.durationSec).toBeCloseTo(a.durationSec!, 3);
      expect(b.beatgrid).toEqual(a.beatgrid.map((g) => ({ startSec: g.startSec, bpm: a.bpm })));
      expect(b.cues.map((c) => [c.hotcue, c.startSec])).toEqual(a.cues.map((c) => [c.hotcue, c.startSec]));
    }
  });

  it('루프·메모리 큐·이름, 그리고 Traktor에서 읽은 곡은 원래 경로 그대로', () => {
    const tr = t('x', {
      location: 'D:/Music/x.mp3',
      cues: [
        { type: 'loop', hotcue: 2, startSec: 10, endSec: 14, name: 'Drop loop' },
        { type: 'cue', hotcue: null, startSec: 3.5 },
        { type: 'fade-in', hotcue: null, startSec: 1 },
      ],
    });
    const back = parseLibraryFiles([{ name: 'o.nml', bytes: enc(toTraktorNml([{ name: 'P', trackIds: ['x'] }], [tr]).text) }]);
    expect(back.tracks[0].cues).toEqual([
      { type: 'loop', hotcue: 2, startSec: 10, endSec: 14, name: 'Drop loop' },
      { type: 'cue', hotcue: null, startSec: 3.5 },
      { type: 'fade-in', hotcue: null, startSec: 1 },
    ]);
    expect(back.tracks[0].location).toBe('D:/Music/x.mp3');

    // NML → NML: 볼륨 이름과 플레이리스트 키가 그대로
    const again = toTraktorNml(back.playlists, back.tracks);
    expect(again.text).toContain('VOLUME="D:"');
    expect(again.text).toContain('KEY="D:/:Music/:x.mp3"');
    expect(again.defaultVolume).toBe(0);
  });

  it('경로 없는 곡은 빼고 센다', () => {
    const r = toTraktorNml([{ name: 'P', trackIds: ['a', 'b'] }], [t('a', { location: '/m/a.mp3' }), t('b')]);
    expect(r).toMatchObject({ written: 1, skippedNoLocation: 1 });
  });
});

describe('Serato 크레이트', () => {
  it('경로는 드라이브 루트 기준', () => {
    expect(seratoCratePath('/Users/dj/Music/a.mp3')).toEqual({ drive: '', path: 'Users/dj/Music/a.mp3' });
    expect(seratoCratePath('D:\\Music\\a.mp3')).toEqual({ drive: 'D:', path: 'Music/a.mp3' });
    expect(seratoCratePath('/Volumes/USB/Music/a.mp3')).toEqual({ drive: 'USB', path: 'Music/a.mp3' });
  });

  it('파일 이름의 %%는 하위 크레이트', () => {
    expect(crateFileName('Peak Time', ['Sets'])).toBe('Sets%%Peak Time.crate');
    expect(crateFileName('a/b: 100%%', [])).toBe('a_b_ 100%.crate');
    expect(crateName(crateFileName('Peak', ['Smart crates', '장르']))).toEqual({ path: ['Smart crates', '장르'], name: 'Peak' });
  });

  it('우리 파서로 다시 읽고, 원래 Serato 라이브러리와 연결된다', () => {
    const tracks = [t('a', { location: '/Users/dj/Music/a.mp3' }), t('b', { location: '/Users/dj/Music/b.flac' }), t('c'), t('a2', { location: '/Users/dj/Music/a.mp3' })];
    const r = toSeratoCrate(tracks);
    expect(r).toMatchObject({ written: 2, skippedNoLocation: 1 });
    expect(parseSeratoCrate(r.bytes)).toEqual(['Users/dj/Music/a.mp3', 'Users/dj/Music/b.flac']);
    const vlen = new DataView(r.bytes.buffer).getUint32(4);
    expect(new TextDecoder('utf-16be').decode(r.bytes.subarray(8, 8 + vlen))).toBe('1.0/Serato ScratchLive Crate');
  });
});

describe('형식 한 곳에서', () => {
  const tracks = new Map([
    ['a', t('a', { title: 'A', location: '/Users/dj/a.mp3' })],
    ['b', t('b', { title: 'B', location: 'D:/b.mp3' })],
  ]);
  const job = { baseName: 'Gig / Friday', tracks, sourcePlatform: 'rekordbox' as const, folder: 'Gig check' };

  it('하나면 파일 하나, 여러 개면 ZIP', () => {
    const one = buildExport('m3u8', { ...job, playlists: [{ name: 'P', trackIds: ['a'] }] });
    expect(one).toMatchObject({ fileName: 'Gig _ Friday.m3u8', written: 1 });
    const many = buildExport('m3u8', { ...job, playlists: [{ name: 'P', trackIds: ['a'] }, { name: 'P', trackIds: ['b'], path: ['X'] }] });
    expect(many.fileName).toBe('Gig _ Friday.zip');
    const zipText = new TextDecoder().decode(many.data as Uint8Array);
    expect(zipText).toContain('P.m3u8');
    expect(zipText).toContain('X/P.m3u8');

    const crate = buildExport('serato', { ...job, playlists: [{ name: 'P', trackIds: ['a', 'b'] }] });
    expect(crate.fileName).toBe('Gig check%%P.crate');
    expect(crate.warn).toContain('여러 드라이브');
    const crates = buildExport('serato', { ...job, playlists: [{ name: 'P', trackIds: ['a'] }, { name: 'Q', trackIds: ['a'], path: ['S'] }] });
    expect(crates.fileName).toBe('Gig _ Friday (Serato).zip');
    expect(new TextDecoder().decode(crates.data as Uint8Array)).toContain('Subcrates/Gig check%%S%%Q.crate');

    expect(buildExport('traktor', { ...job, playlists: [{ name: 'P', trackIds: ['a'] }], macVolume: 'SSD' }).data).toContain('VOLUME="SSD"');
    expect(buildExport('rekordbox', { ...job, playlists: [{ name: 'P', trackIds: ['a'] }] }).howTo).toContain('Gig check');
  });
});
