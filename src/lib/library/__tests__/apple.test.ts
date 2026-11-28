import { describe, expect, it } from 'vitest';
import { parseText } from './helpers';

const PLIST = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Major Version</key><integer>1</integer>
  <key>Application Version</key><string>1.4.5</string>
  <key>Tracks</key>
  <dict>
    <key>501</key>
    <dict>
      <key>Track ID</key><integer>501</integer>
      <key>Name</key><string>Glass Theory</string>
      <key>Artist</key><string>Ilse</string>
      <key>Genre</key><string>Minimal</string>
      <key>Kind</key><string>MPEG audio file</string>
      <key>Size</key><integer>9000000</integer>
      <key>Total Time</key><integer>402000</integer>
      <key>Year</key><integer>2018</integer>
      <key>BPM</key><integer>124</integer>
      <key>Date Added</key><date>2022-05-06T10:00:00Z</date>
      <key>Bit Rate</key><integer>320</integer>
      <key>Sample Rate</key><integer>44100</integer>
      <key>Comments</key><string>9A - Energy 6</string>
      <key>Play Count</key><integer>7</integer>
      <key>Rating</key><integer>80</integer>
      <key>Location</key><string>file:///Users/dj/Music/Glass%20Theory.mp3</string>
    </dict>
    <key>502</key>
    <dict><key>Track ID</key><integer>502</integer><key>Name</key><string>Podcast Ep</string><key>Podcast</key><true/><key>Total Time</key><integer>3600000</integer></dict>
    <key>503</key>
    <dict><key>Track ID</key><integer>503</integer><key>Name</key><string>Streamed</string><key>Track Type</key><string>Remote</string><key>Apple Music</key><true/><key>Total Time</key><integer>200000</integer></dict>
    <key>504</key>
    <dict>
      <key>Track ID</key><integer>504</integer>
      <key>Name</key><string>Win Song</string>
      <key>Kind</key><string>Apple Lossless audio file</string>
      <key>Total Time</key><integer>250000</integer>
      <key>Location</key><string>file://localhost/C:/Music/Win%20Song.m4a</string>
      <key>Rating</key><integer>60</integer><key>Rating Computed</key><true/>
    </dict>
  </dict>
  <key>Playlists</key>
  <array>
    <dict><key>Name</key><string>Library</string><key>Master</key><true/><key>Playlist Items</key><array><dict><key>Track ID</key><integer>501</integer></dict></array></dict>
    <dict><key>Name</key><string>Music</string><key>Distinguished Kind</key><integer>4</integer><key>Playlist Items</key><array><dict><key>Track ID</key><integer>501</integer></dict></array></dict>
    <dict><key>Name</key><string>Gigs</string><key>Playlist Persistent ID</key><string>F1</string><key>Folder</key><true/></dict>
    <dict>
      <key>Name</key><string>Sunday</string>
      <key>Parent Persistent ID</key><string>F1</string>
      <key>Playlist Persistent ID</key><string>P2</string>
      <key>Playlist Items</key>
      <array>
        <dict><key>Track ID</key><integer>504</integer></dict>
        <dict><key>Track ID</key><integer>501</integer></dict>
        <dict><key>Track ID</key><integer>502</integer></dict>
      </array>
    </dict>
  </array>
</dict>
</plist>`;

describe('Apple Music Library.xml', () => {
  const lib = parseText('Library.xml', PLIST);

  it('팟캐스트/스트리밍 제외', () => {
    expect(lib.platform).toBe('apple');
    expect(lib.appVersion).toBe('1.4.5');
    expect(lib.tracks.map((t) => t.id)).toEqual(['501', '504']);
    expect(lib.skipped).toMatchObject({ nonMusic: 1, notLocal: 1 });
  });

  it('필드와 코멘트 속 키', () => {
    expect(lib.tracks[0]).toMatchObject({
      title: 'Glass Theory',
      artist: 'Ilse',
      bpm: 124,
      camelot: '9A',
      energy: 6,
      durationSec: 402,
      dateAdded: '2022-05-06',
      playCount: 7,
      rating: 4,
      fileSizeBytes: 9000000,
      location: '/Users/dj/Music/Glass Theory.mp3',
      fileType: 'mp3',
    });
  });

  it('자동 계산된 별점은 무시, 윈도우 경로', () => {
    expect(lib.tracks[1]).toMatchObject({ location: 'C:/Music/Win Song.m4a', fileType: 'm4a' });
    expect(lib.tracks[1].rating).toBeUndefined();
  });

  it('폴더 계층이 있는 플레이리스트, 기본 목록 제외', () => {
    expect(lib.playlists).toEqual([{ id: 'pl0', name: 'Sunday', path: ['Gigs'], trackIds: ['504', '501'] }]);
  });
});
