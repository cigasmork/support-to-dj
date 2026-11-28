import { describe, expect, it } from 'vitest';
import { parseLibraryFiles } from '../../library';
import { sampleRekordboxXml } from '../../library/sample';
import type { Track } from '../../library/types';
import { pathToFileUrl, safeFileName, toM3u8, toRekordboxXml } from '../index';

const enc = (s: string) => new TextEncoder().encode(s);

const track = (p: Partial<Track>): Track => ({ id: 'x', title: 'T', artist: 'A', cues: [], beatgrid: [], ...p });

describe('파일 경로 → URL', () => {
  it('윈도우·macOS 경로, 특수 문자', () => {
    expect(pathToFileUrl('C:\\Music\\a b.mp3')).toBe('file://localhost/C:/Music/a%20b.mp3');
    expect(pathToFileUrl('/Users/me/Rock & Roll #1.mp3')).toBe('file://localhost/Users/me/Rock%20%26%20Roll%20%231.mp3');
    expect(pathToFileUrl('/Users/me/음악/곡.wav')).toBe(`file://localhost/Users/me/${encodeURIComponent('음악')}/${encodeURIComponent('곡')}.wav`);
  });
});

describe('m3u8', () => {
  it('경로 없는 곡은 빼고 길이·이름을 적는다', () => {
    const r = toM3u8('My\nList', [track({ title: 'One', durationSec: 301.6, location: '/m/1.mp3' }), track({ id: 'y', title: 'Two' })]);
    expect(r.text).toBe('#EXTM3U\n#PLAYLIST:My List\n#EXTINF:302,A - One\n/m/1.mp3\n');
    expect(r).toMatchObject({ written: 1, skippedNoLocation: 1 });
  });
});

describe('Rekordbox XML', () => {
  it('내보낸 파일을 다시 읽으면 곡·큐·그리드·플레이리스트가 같다', () => {
    const lib = parseLibraryFiles([{ name: 's.xml', bytes: enc(sampleRekordboxXml(40)) }]);
    const ids = lib.tracks.slice(0, 12).map((t) => t.id);
    const r = toRekordboxXml([{ name: 'Gig check · 키 없음 & "테스트"', trackIds: [...ids, ids[0]] }], lib.tracks, { sourcePlatform: 'rekordbox', folder: 'Gig check' });
    expect(r.written).toBe(12);

    const back = parseLibraryFiles([{ name: 'out.xml', bytes: enc(r.text) }]);
    expect(back.platform).toBe('rekordbox');
    expect(back.tracks).toHaveLength(12);
    expect(back.playlists).toHaveLength(1);
    expect(back.playlists[0]).toMatchObject({ name: 'Gig check · 키 없음 & "테스트"', path: ['Gig check'] });
    expect(back.playlists[0].trackIds).toHaveLength(13);

    const strip = (t: Track) => {
      const { id: _id, ...rest } = t;
      return rest;
    };
    for (let i = 0; i < 12; i++) expect(strip(back.tracks[i])).toEqual(strip(lib.tracks[i]));
  });

  it('다른 앱 라이브러리는 키를 음이름으로 쓰고, 경로 없는 곡은 뺀다', () => {
    const r = toRekordboxXml(
      [{ name: 'P', trackIds: ['a', 'b', 'missing'] }],
      [
        track({ id: 'a', camelot: '8A', keyRaw: '8A', location: 'D:/Music/a.mp3', bpm: 124, rating: 3, cues: [{ type: 'loop', hotcue: 2, startSec: 1, endSec: 9, color: '#ff0000' }, { type: 'loop', hotcue: null, startSec: 4 }] }),
        track({ id: 'b' }),
      ],
      { sourcePlatform: 'traktor' },
    );
    expect(r).toMatchObject({ written: 1, skippedNoLocation: 1 });
    expect(r.text).toContain('Tonality="Am"');
    expect(r.text).toContain('Rating="153"');
    expect(r.text).toContain('Location="file://localhost/D:/Music/a.mp3"');
    expect(r.text).toContain('<POSITION_MARK Name="" Type="4" Start="1.000" End="9.000" Num="2" Red="255" Green="0" Blue="0"/>');
    expect(r.text).toContain('<POSITION_MARK Name="" Type="0" Start="4.000" Num="-1"/>');
    const back = parseLibraryFiles([{ name: 'o.xml', bytes: enc(r.text) }]);
    expect(back.tracks[0]).toMatchObject({ camelot: '8A', location: 'D:/Music/a.mp3', bpm: 124, rating: 3 });
  });

  it('파일 이름 정리', () => {
    expect(safeFileName('Peak / Time: "v2"?')).toBe('Peak _ Time_ _v2_');
  });
});
