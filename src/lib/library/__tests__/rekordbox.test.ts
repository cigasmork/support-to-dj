import { describe, expect, it } from 'vitest';
import { LibraryError } from '../types';
import { parseText } from './helpers';

const XML = `<?xml version="1.0" encoding="UTF-8"?>
<DJ_PLAYLISTS Version="1.0.0">
  <PRODUCT Name="rekordbox" Version="6.8.5" Company="AlphaTheta"/>
  <COLLECTION Entries="4">
    <TRACK TrackID="101" Name="Harbour Lights" Artist="Test Artist" Album="Night EP" Genre="Deep House" Kind="MP3 File"
      Size="9876543" TotalTime="372" Year="2021" AverageBpm="122.00" DateAdded="2023-01-05" BitRate="320" SampleRate="44100"
      Comments="8A - Energy 6" PlayCount="12" Rating="204" Location="file://localhost/Users/dj/Music/Harbour%20Lights.mp3"
      Remixer="" Tonality="Am" Label="Tide" Mix="Original Mix">
      <TEMPO Inizio="0.025" Bpm="122.00" Metro="4/4" Battito="1"/>
      <POSITION_MARK Name="Drop" Type="0" Start="64.025" Num="0" Red="40" Green="226" Blue="20"/>
      <POSITION_MARK Name="" Type="0" Start="0.025" Num="-1"/>
      <POSITION_MARK Name="Loop" Type="4" Start="96.0" End="104.0" Num="1"/>
    </TRACK>
    <TRACK TrackID="102" Name="" Artist="B" Kind="FLAC File" TotalTime="300" Tonality="F#m" AverageBpm="0.00"
      Location="file://localhost/C:/Music/Second%20Track.flac" PlayCount="0" Rating="0"/>
    <TRACK TrackID="103" Name="NOISE" Location="file://localhost/Users/dj/Music/PioneerDJ/Sampler/OSC_SAMPLER/PRESET%20ONESHOT/NOISE.wav" TotalTime="2"/>
    <TRACK TrackID="104" Name="Short" TotalTime="12" Location="file://localhost/Users/dj/Music/short.wav"/>
  </COLLECTION>
  <PLAYLISTS>
    <NODE Type="0" Name="ROOT" Count="2">
      <NODE Type="0" Name="Gigs" Count="1">
        <NODE Name="Friday" Type="1" KeyType="0" Entries="3"><TRACK Key="102"/><TRACK Key="101"/><TRACK Key="103"/></NODE>
      </NODE>
      <NODE Name="By path" Type="1" KeyType="1" Entries="1"><TRACK Key="file://localhost/Users/dj/Music/Harbour%20Lights.mp3"/></NODE>
    </NODE>
  </PLAYLISTS>
</DJ_PLAYLISTS>`;

describe('Rekordbox XML', () => {
  const lib = parseText('rekordbox.xml', XML);

  it('플랫폼과 건너뛴 항목', () => {
    expect(lib.platform).toBe('rekordbox');
    expect(lib.appVersion).toBe('6.8.5');
    expect(lib.tracks.map((t) => t.id)).toEqual(['101', '102']);
    expect(lib.skipped).toMatchObject({ builtIn: 1, tooShort: 1 });
  });

  it('트랙 필드', () => {
    const t = lib.tracks[0];
    expect(t).toMatchObject({
      title: 'Harbour Lights',
      artist: 'Test Artist',
      genre: 'Deep House',
      bpm: 122,
      keyRaw: 'Am',
      camelot: '8A',
      energy: 6,
      durationSec: 372,
      bitrateKbps: 320,
      sampleRateHz: 44100,
      fileType: 'mp3',
      year: 2021,
      dateAdded: '2023-01-05',
      playCount: 12,
      rating: 4,
      location: '/Users/dj/Music/Harbour Lights.mp3',
      mix: 'Original Mix',
    });
    expect(t.remixer).toBeUndefined();
  });

  it('큐와 비트그리드', () => {
    const t = lib.tracks[0];
    expect(t.beatgrid).toEqual([{ startSec: 0.025, bpm: 122, beatInBar: 1 }]);
    expect(t.cues).toEqual([
      { type: 'cue', hotcue: 0, startSec: 64.025, name: 'Drop', color: '#28e214' },
      { type: 'cue', hotcue: null, startSec: 0.025 },
      { type: 'loop', hotcue: 1, startSec: 96, endSec: 104, name: 'Loop' },
    ]);
  });

  it('제목이 비면 파일 이름, 윈도우 경로, BPM 0은 없음', () => {
    const t = lib.tracks[1];
    expect(t.title).toBe('Second Track');
    expect(t.location).toBe('C:/Music/Second Track.flac');
    expect(t.camelot).toBe('11A');
    expect(t.bpm).toBeUndefined();
    expect(t.rating).toBeUndefined();
    expect(t.playCount).toBe(0);
    expect(t.fileType).toBe('flac');
  });

  it('플레이리스트(폴더 경로, 건너뛴 트랙 제외, Location 키)', () => {
    expect(lib.playlists).toEqual([
      { id: 'pl0', name: 'Friday', path: ['Gigs'], trackIds: ['102', '101'] },
      { id: 'pl1', name: 'By path', path: [], trackIds: ['101'] },
    ]);
  });
});

describe('Rekordbox 오류 처리', () => {
  it('제어 문자와 이스케이프 안 된 & 는 정리 후 읽는다', () => {
    const bad = XML.replace('Night EP', 'Night & Day\u0003');
    const lib = parseText('rekordbox.xml', bad);
    expect(lib.tracks[0].album).toBe('Night & Day');
    expect(lib.warnings[0]).toMatch(/정리/);
  });

  it('중간에 잘린 파일', () => {
    const cut = XML.slice(0, XML.length / 2);
    expect(() => parseText('rekordbox.xml', cut)).toThrowError(LibraryError);
    try {
      parseText('rekordbox.xml', cut);
    } catch (e) {
      expect((e as LibraryError).code).toBe('truncated');
    }
  });

  it('트랙이 없으면 empty', () => {
    const empty = '<?xml version="1.0"?><DJ_PLAYLISTS><COLLECTION Entries="0"/></DJ_PLAYLISTS>';
    expect(() => parseText('x.xml', empty)).toThrowError(/트랙이 없습니다/);
  });
});
