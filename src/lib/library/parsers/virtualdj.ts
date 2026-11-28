/**
 * VirtualDJ database.xml 파서 (Documents/VirtualDJ/database.xml).
 *
 * <VirtualDJ_Database Version>
 *   <Song FilePath FileSize>
 *     <Tags Author Title Genre Album Label Remix Year Stars Bpm Key/>
 *     <Infos SongLength(초) FirstSeen(유닉스초) LastPlay PlayCount Bitrate/>
 *     <Comment>텍스트</Comment>
 *     <Scan Bpm Key/>    Bpm은 BPM이 아니라 "한 박의 길이(초)"다. 0.4839 → 124 BPM
 *     <Poi Pos(초) Type="beatgrid|cue|loop|automix…" Num(1부터) Name/>
 *   </Song>
 * 플레이리스트는 별도 .vdjfolder 파일이라 여기에는 없다.
 */
import { camelotFromText, energyFromText, toCamelot } from '../keys';
import type { BeatgridMarker, Cue, ParsedLibrary, ResolvedOptions, Track } from '../types';
import { LibraryError } from '../types';
import {
  VIDEO_EXT,
  fileTypeOf,
  idAllocator,
  isTooShort,
  isoFromUnix,
  newSkipCounts,
  positive,
  round2,
  str,
  titleFromPath,
  toInt,
  toNum,
  yearOf,
} from '../util';
import { child, childrenNamed, type XmlNode } from '../xml';

/** VirtualDJ는 박 길이(초)를 저장한다. 5초 미만이면 박 길이로 보고 BPM으로 바꾼다. */
function vdjBpm(v: number | undefined): number | undefined {
  if (v === undefined || v <= 0) return undefined;
  return round2(v < 5 ? 60 / v : v);
}

export function parseVirtualDJ(root: XmlNode, opts: ResolvedOptions): ParsedLibrary {
  const songs = childrenNamed(root, 'Song');
  if (!songs.length) throw new LibraryError('empty', 'VirtualDJ 데이터베이스에 트랙이 없습니다.');

  const skipped = newSkipCounts();
  const tracks: Track[] = [];
  const allocate = idAllocator();

  songs.forEach((s, i) => {
    const path = str(s.attrs.FilePath);
    const tags = child(s, 'Tags')?.attrs ?? {};
    const infos = child(s, 'Infos')?.attrs ?? {};
    const scan = child(s, 'Scan')?.attrs ?? {};

    // netsearch:// 같은 스트리밍 항목과 영상은 DJ 음원 파일이 아니다.
    if (!path || /^[a-z][a-z0-9+.-]*:\/\//i.test(path)) {
      skipped.nonMusic++;
      return;
    }
    const fileType = fileTypeOf(path);
    if (fileType && VIDEO_EXT.has(fileType)) {
      skipped.nonMusic++;
      return;
    }
    const durationSec = positive(toNum(infos.SongLength));
    if (isTooShort(durationSec, opts)) {
      skipped.tooShort++;
      return;
    }

    const bpm = vdjBpm(toNum(tags.Bpm)) ?? vdjBpm(toNum(scan.Bpm));
    const comment = str(child(s, 'Comment')?.text) ?? str(tags.Comment);
    const keyRaw = str(tags.Key) ?? str(scan.Key);

    const cues: Cue[] = [];
    const beatgrid: BeatgridMarker[] = [];
    for (const p of childrenNamed(s, 'Poi')) {
      const pos = toNum(p.attrs.Pos);
      if (pos === undefined) continue;
      const type = p.attrs.Type ?? (p.attrs.Num ? 'cue' : '');
      if (type === 'beatgrid') {
        if (bpm) beatgrid.push({ startSec: pos, bpm });
      } else if (type === 'cue') {
        const num = toInt(p.attrs.Num);
        const name = str(p.attrs.Name);
        cues.push({
          type: 'cue',
          hotcue: num !== undefined && num >= 1 ? num - 1 : null,
          startSec: pos,
          ...(name ? { name } : {}),
        });
      } else if (type === 'loop') {
        const name = str(p.attrs.Name);
        cues.push({ type: 'loop', hotcue: null, startSec: pos, ...(name ? { name } : {}) });
      }
      // automix, remix, action 포인트는 큐가 아니라서 건너뛴다.
    }

    const stars = toInt(tags.Stars);
    tracks.push({
      id: allocate(path, i),
      title: str(tags.Title) ?? titleFromPath(path) ?? 'Untitled',
      artist: str(tags.Author) ?? '',
      album: str(tags.Album),
      genre: str(tags.Genre),
      label: str(tags.Label),
      remixer: str(tags.Remix),
      composer: str(tags.Composer),
      grouping: str(tags.Grouping),
      comment,
      bpm,
      keyRaw,
      camelot: toCamelot(keyRaw) ?? camelotFromText(comment),
      energy: energyFromText(comment),
      durationSec,
      bitrateKbps: positive(toNum(infos.Bitrate)),
      fileSizeBytes: positive(toNum(s.attrs.FileSize)),
      fileType,
      year: yearOf(tags.Year),
      dateAdded: isoFromUnix(toNum(infos.FirstSeen)),
      lastPlayed: isoFromUnix(toNum(infos.LastPlay)),
      playCount: toInt(infos.PlayCount),
      rating: stars !== undefined && stars > 0 ? Math.min(5, stars) : undefined,
      location: path,
      cues,
      beatgrid,
    });
  });

  if (!tracks.length) throw new LibraryError('empty', 'VirtualDJ 데이터베이스에서 로컬 음원 트랙을 찾지 못했습니다.');

  return {
    platform: 'virtualdj',
    appVersion: str(root.attrs.Version),
    tracks,
    playlists: [],
    skipped,
    warnings: ['VirtualDJ 플레이리스트는 database.xml에 없어서 불러오지 않았습니다.'],
  };
}
