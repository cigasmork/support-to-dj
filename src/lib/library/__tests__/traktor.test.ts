import { describe, expect, it } from 'vitest';
import { enc, parseText } from './helpers';
import { parseLibraryFiles } from '../index';

const NML = `<?xml version="1.0" encoding="UTF-8" standalone="no" ?>
<NML VERSION="19"><HEAD COMPANY="www.native-instruments.com" PROGRAM="Traktor"></HEAD>
<MUSICFOLDERS></MUSICFOLDERS>
<COLLECTION ENTRIES="3">
<ENTRY MODIFIED_DATE="2024/3/1" TITLE="Copper Tone" ARTIST="Ostra">
<LOCATION DIR="/:Users/:dj/:Music/:" FILE="copper.mp3" VOLUME="Macintosh HD" VOLUMEID="abc"></LOCATION>
<ALBUM TRACK="2" TITLE="Signals"></ALBUM>
<INFO BITRATE="320000" GENRE="Techno" LABEL="Low Hours" COMMENT="Energy 7" KEY="1m" PLAYCOUNT="5" PLAYTIME="401" PLAYTIME_FLOAT="400.5"
  RANKING="153" IMPORT_DATE="2023/7/9" RELEASE_DATE="2020/1/1" FILESIZE="15000" LAST_PLAYED="2024/2/1"></INFO>
<TEMPO BPM="128.000061" BPM_QUALITY="100.000000"></TEMPO>
<MUSICAL_KEY VALUE="21"></MUSICAL_KEY>
<CUE_V2 NAME="AutoGrid" DISPL_ORDER="0" TYPE="4" START="51.2" LEN="0" REPEATS="-1" HOTCUE="0"></CUE_V2>
<CUE_V2 NAME="n.n." DISPL_ORDER="0" TYPE="0" START="30051.2" LEN="0" REPEATS="-1" HOTCUE="1"></CUE_V2>
<CUE_V2 NAME="Build" DISPL_ORDER="0" TYPE="5" START="60000" LEN="7500" REPEATS="-1" HOTCUE="-1"></CUE_V2>
</ENTRY>
<ENTRY TITLE="Win Track" ARTIST="X"><LOCATION DIR="/:Music/:" FILE="w.wav" VOLUME="D:"></LOCATION><INFO PLAYTIME="250"></INFO><MUSICAL_KEY VALUE="3"></MUSICAL_KEY></ENTRY>
<ENTRY TITLE="Loop sample" ARTIST=""><LOCATION DIR="/:Samples/:" FILE="l.wav" VOLUME="D:"></LOCATION><INFO PLAYTIME="8"></INFO></ENTRY>
</COLLECTION>
<PLAYLISTS><NODE TYPE="FOLDER" NAME="$ROOT"><SUBNODES COUNT="2">
<NODE TYPE="FOLDER" NAME="Sets"><SUBNODES COUNT="1">
<NODE TYPE="PLAYLIST" NAME="Warmup"><PLAYLIST ENTRIES="2" TYPE="LIST" UUID="x">
<ENTRY><PRIMARYKEY TYPE="TRACK" KEY="D:/:Music/:w.wav"></PRIMARYKEY></ENTRY>
<ENTRY><PRIMARYKEY TYPE="TRACK" KEY="Macintosh HD/:Users/:dj/:Music/:copper.mp3"></PRIMARYKEY></ENTRY>
</PLAYLIST></NODE></SUBNODES></NODE>
<NODE TYPE="SMARTLIST" NAME="Smart"><SMARTLIST UUID="y"><SEARCH_EXPRESSION VERSION="1" QUERY="$RATING &gt; 3"></SEARCH_EXPRESSION></SMARTLIST></NODE>
</SUBNODES></NODE></PLAYLISTS></NML>`;

describe('Traktor NML', () => {
  const lib = parseText('collection.nml', NML);
  const [copper, win] = lib.tracks;

  it('reads individual grid BPM values and falls back to track BPM', () => {
    const input = NML.replace('<CUE_V2 NAME="AutoGrid" DISPL_ORDER="0" TYPE="4" START="51.2" LEN="0" REPEATS="-1" HOTCUE="0"></CUE_V2>',
      '<CUE_V2 NAME="AutoGrid" TYPE="4" START="51.2"><GRID BPM="131.38"></GRID></CUE_V2><CUE_V2 TYPE="4" START="520"><GRID BPM="132.05"></GRID></CUE_V2><CUE_V2 TYPE="4" START="1000"><GRID BPM="0"></GRID></CUE_V2>');
    expect(parseText('collection.nml', input).tracks[0].beatgrid).toEqual([
      { startSec: 0.0512, bpm: 131.38 },
      { startSec: 0.52, bpm: 132.05 },
      { startSec: 1, bpm: 128 },
    ]);
  });

  it('기본 필드', () => {
    expect(lib.platform).toBe('traktor');
    expect(lib.tracks).toHaveLength(2);
    expect(lib.skipped.tooShort).toBe(1);
    expect(copper).toMatchObject({
      id: 'Macintosh HD/:Users/:dj/:Music/:copper.mp3',
      title: 'Copper Tone',
      artist: 'Ostra',
      album: 'Signals',
      genre: 'Techno',
      label: 'Low Hours',
      bpm: 128,
      keyRaw: '1m',
      camelot: '8A',
      energy: 7,
      durationSec: 400.5,
      bitrateKbps: 320,
      fileSizeBytes: 15000 * 1024,
      year: 2020,
      dateAdded: '2023-07-09',
      lastPlayed: '2024-02-01',
      playCount: 5,
      rating: 3,
      location: '/Users/dj/Music/copper.mp3',
      fileType: 'mp3',
    });
  });

  it('그리드 마커는 비트그리드로, 나머지는 큐로', () => {
    expect(copper.beatgrid).toEqual([{ startSec: 0.0512, bpm: 128 }]);
    expect(copper.cues).toEqual([
      { type: 'cue', hotcue: 1, startSec: 30.0512 },
      { type: 'loop', hotcue: null, startSec: 60, endSec: 67.5, name: 'Build' },
    ]);
  });

  it('윈도우 드라이브 경로와 MUSICAL_KEY 대체', () => {
    expect(win.location).toBe('D:/Music/w.wav');
    expect(win.camelot).toBe('5B');
  });

  it('플레이리스트(스마트리스트 제외)', () => {
    expect(lib.playlists).toEqual([{ id: 'pl0', name: 'Warmup', path: ['Sets'], trackIds: [win.id, copper.id] }]);
  });
});

describe('짧은 파일 포함', () => {
  it('minDurationSec 0이면 짧은 루프도 읽고 플레이리스트에 남는다', () => {
    const loops = NML.replace('<ENTRY><PRIMARYKEY TYPE="TRACK" KEY="D:/:Music/:w.wav"></PRIMARYKEY></ENTRY>', '<ENTRY><PRIMARYKEY TYPE="TRACK" KEY="D:/:Samples/:l.wav"></PRIMARYKEY></ENTRY>');
    const off = parseLibraryFiles([{ name: 'c.nml', bytes: enc(loops) }]);
    const on = parseLibraryFiles([{ name: 'c.nml', bytes: enc(loops) }], { minDurationSec: 0 });
    const warmup = (l: typeof on) => l.playlists.find((p) => p.name === 'Warmup')!.trackIds.map((id) => l.tracks.find((t) => t.id === id)!.title);
    expect(off.skipped.tooShort).toBe(1);
    expect(warmup(off)).toEqual(['Copper Tone']);
    expect(on.skipped.tooShort).toBe(0);
    expect(on.tracks).toHaveLength(3);
    expect(warmup(on)).toEqual(['Loop sample', 'Copper Tone']);
  });
});
