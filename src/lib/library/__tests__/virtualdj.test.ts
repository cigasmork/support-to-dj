import { describe, expect, it } from 'vitest';
import { parseText } from './helpers';

const XML = `<?xml version="1.0" encoding="UTF-8"?>
<VirtualDJ_Database Version="2024">
 <Song FilePath="C:\\Music\\Fern Bloom.mp3" FileSize="8000000">
  <Tags Author="Juno" Title="Fern Bloom" Genre="House" Album="A" Year="2019" Stars="4" Remix="Dub" />
  <Infos SongLength="365.5" FirstSeen="1672531200" PlayCount="3" Bitrate="256" LastPlay="1700000000" />
  <Comment>Energy 5 - warm</Comment>
  <Scan Version="801" Bpm="0.483871" AltBpm="0.967742" Volume="1.1" Key="Gm" Flag="32768" />
  <Poi Pos="0.12" Type="beatgrid" />
  <Poi Name="Drop" Pos="61.2" Num="1" Type="cue" />
  <Poi Pos="10" Type="automix" Point="realStart" />
 </Song>
 <Song FilePath="netsearch://dz123"><Tags Author="Stream" Title="S"/><Infos SongLength="200"/></Song>
 <Song FilePath="C:\\Videos\\clip.mp4"><Infos SongLength="200"/></Song>
 <Song FilePath="C:\\Music\\no-tags.wav"><Infos SongLength="240"/><Scan Bpm="0.5" Key="C"/></Song>
</VirtualDJ_Database>`;

describe('VirtualDJ database.xml', () => {
  const lib = parseText('database.xml', XML);

  it('스트리밍/영상 제외', () => {
    expect(lib.platform).toBe('virtualdj');
    expect(lib.tracks).toHaveLength(2);
    expect(lib.skipped.nonMusic).toBe(2);
  });

  it('박 길이(초)를 BPM으로 바꾼다', () => {
    const t = lib.tracks[0];
    expect(t).toMatchObject({
      id: 'C:\\Music\\Fern Bloom.mp3',
      title: 'Fern Bloom',
      artist: 'Juno',
      remixer: 'Dub',
      bpm: 124,
      camelot: '6A',
      energy: 5,
      comment: 'Energy 5 - warm',
      durationSec: 365.5,
      bitrateKbps: 256,
      fileSizeBytes: 8000000,
      dateAdded: '2023-01-01',
      lastPlayed: '2023-11-14',
      playCount: 3,
      rating: 4,
      fileType: 'mp3',
    });
    expect(t.beatgrid).toEqual([{ startSec: 0.12, bpm: 124 }]);
    expect(t.cues).toEqual([{ type: 'cue', hotcue: 0, startSec: 61.2, name: 'Drop' }]);
  });

  it('태그가 없으면 파일 이름', () => {
    expect(lib.tracks[1]).toMatchObject({ title: 'no-tags', bpm: 120, camelot: '8B' });
  });
});
