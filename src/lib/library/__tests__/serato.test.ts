import { describe, expect, it } from 'vitest';
import { LibraryError } from '../types';
import { parseFiles, rec, seratoFile, t, u32 } from './helpers';

const DB = seratoFile(
  t('vrsn', '2.0/Serato Scratch LIVE Database'),
  rec(
    'otrk',
    t('ttyp', 'mp3'),
    t('pfil', 'Users/dj/Music/a.mp3'),
    t('tsng', 'Track A'),
    t('tart', 'Art'),
    t('tgen', 'Techno'),
    t('tlen', '06:01.50'),
    t('tbit', '320.0kbps'),
    t('tsmp', '44.1k'),
    t('tbpm', '126.00'),
    t('tkey', 'Dm'),
    t('tcom', 'Energy 8'),
    t('tsiz', '13.8MB'),
    t('ttyr', '2022'),
    rec('uadd', u32(1672531200)),
    rec('bmis', new Uint8Array([0])),
  ),
  rec('otrk', t('ttyp', 'mp4'), t('pfil', 'Users/dj/Movies/v.mp4'), t('tlen', '03:00.00')),
  rec('otrk', t('ttyp', 'wav'), t('pfil', 'Users/dj/Samples/hit.wav'), t('tlen', '00:01.20')),
  rec('otrk', t('pfil', 'Users/dj/Music/b.flac'), t('tlen', '05:00.00')),
);

const CRATE = seratoFile(
  t('vrsn', '1.0/Serato ScratchLive Crate'),
  rec('osrt', t('tvcn', 'song')),
  rec('otrk', t('ptrk', 'Users/dj/Music/b.flac')),
  rec('otrk', t('ptrk', 'Users/dj/Music/a.mp3')),
  rec('otrk', t('ptrk', 'Users/dj/Music/gone.mp3')),
);

describe('Serato database V2', () => {
  const lib = parseFiles([{ name: 'database V2', bytes: DB }]);

  it('필드 디코딩', () => {
    expect(lib.platform).toBe('serato');
    expect(lib.appVersion).toBe('2.0/Serato Scratch LIVE Database');
    expect(lib.tracks).toHaveLength(2);
    expect(lib.skipped).toMatchObject({ nonMusic: 1, tooShort: 1 });
    expect(lib.tracks[0]).toMatchObject({
      id: 'users/dj/music/a.mp3',
      title: 'Track A',
      artist: 'Art',
      genre: 'Techno',
      durationSec: 361.5,
      bitrateKbps: 320,
      sampleRateHz: 44100,
      bpm: 126,
      keyRaw: 'Dm',
      camelot: '7A',
      energy: 8,
      fileSizeBytes: Math.round(13.8 * 1024 * 1024),
      year: 2022,
      dateAdded: '2023-01-01',
      location: '/Users/dj/Music/a.mp3',
      fileType: 'mp3',
    });
    expect(lib.tracks[1]).toMatchObject({ title: 'b', fileType: 'flac' });
  });

  it('크레이트를 플레이리스트로 연결', () => {
    const withCrate = parseFiles([
      { name: 'database V2', bytes: DB },
      { name: 'Sets%%Peak Time.crate', bytes: CRATE },
    ]);
    expect(withCrate.playlists).toEqual([
      { id: 'crate0', name: 'Peak Time', path: ['Sets'], trackIds: ['users/dj/music/b.flac', 'users/dj/music/a.mp3'] },
    ]);
    expect(withCrate.warnings.some((w) => w.includes('1곡'))).toBe(true);
  });

  it('크레이트만 넣으면 안내', () => {
    try {
      parseFiles([{ name: 'Peak.crate', bytes: CRATE }]);
      expect.unreachable();
    } catch (e) {
      expect((e as LibraryError).code).toBe('serato_crate_only');
    }
  });
});
