/**
 * Traktor collection.nml 파서.
 *
 * <NML VERSION><HEAD PROGRAM/>
 *   <COLLECTION><ENTRY TITLE ARTIST>
 *     <LOCATION VOLUME DIR="/:Users/:me/:" FILE/>   경로 구분자가 "/:"
 *     <ALBUM TITLE/>
 *     <INFO BITRATE(bps) GENRE KEY PLAYCOUNT PLAYTIME RANKING(0~255) IMPORT_DATE(2023/1/5) FILESIZE(KB) …/>
 *     <TEMPO BPM/>  <MUSICAL_KEY VALUE(0~23)/>
 *     <CUE_V2 NAME TYPE START(ms) LEN(ms) HOTCUE/>  TYPE 4 = 비트그리드 마커
 *   </ENTRY></COLLECTION>
 *   <PLAYLISTS><NODE TYPE="FOLDER" NAME="$ROOT"><SUBNODES><NODE TYPE="PLAYLIST"><PLAYLIST><ENTRY><PRIMARYKEY KEY="VOLUME+DIR+FILE"/>
 */
import { camelotFromTraktorValue, energyFromText, toCamelot, camelotFromText } from '../keys';
import type { BeatgridMarker, Cue, CueType, ParsedLibrary, Playlist, ResolvedOptions, Track } from '../types';
import { LibraryError } from '../types';
import {
  fileTypeOf,
  idAllocator,
  isTooShort,
  isoDate,
  newSkipCounts,
  positive,
  ratingFrom255,
  round2,
  str,
  titleFromPath,
  toInt,
  toNum,
  yearOf,
} from '../util';
import { child, childrenNamed, type XmlNode } from '../xml';

const CUE_TYPE: Record<string, CueType> = { '0': 'cue', '1': 'fade-in', '2': 'fade-out', '3': 'load', '5': 'loop' };

/** Traktor 플레이리스트가 트랙을 가리킬 때 쓰는 키. */
function primaryKey(loc: XmlNode | undefined): string | undefined {
  if (!loc) return undefined;
  const { VOLUME = '', DIR = '', FILE = '' } = loc.attrs;
  return FILE ? `${VOLUME}${DIR}${FILE}` : undefined;
}

/** 사람이 읽는 경로. 윈도우는 "D:/Music/x.wav", macOS는 "/Users/me/x.mp3". */
function locationPath(loc: XmlNode | undefined): string | undefined {
  if (!loc) return undefined;
  const { VOLUME = '', DIR = '', FILE = '' } = loc.attrs;
  if (!FILE) return undefined;
  const dir = DIR.replace(/\/:/g, '/');
  return /^[A-Za-z]:$/.test(VOLUME) ? `${VOLUME}${dir}${FILE}` : `${dir}${FILE}`;
}

export function parseTraktor(root: XmlNode, opts: ResolvedOptions): ParsedLibrary {
  const entries = childrenNamed(child(root, 'COLLECTION'), 'ENTRY');
  if (!entries.length) {
    throw new LibraryError(
      'empty',
      'Traktor 파일에 트랙이 없습니다. Track Collection을 우클릭해 Export the Collection으로 내보낸 파일인지 확인해 주세요.',
    );
  }

  const skipped = newSkipCounts();
  const tracks: Track[] = [];
  const allocate = idAllocator();
  const byKey = new Map<string, string>();

  entries.forEach((e, i) => {
    const loc = child(e, 'LOCATION');
    const info = child(e, 'INFO')?.attrs ?? {};
    const location = locationPath(loc);
    const durationSec = positive(toNum(info.PLAYTIME_FLOAT) ?? toNum(info.PLAYTIME));
    if (isTooShort(durationSec, opts)) {
      skipped.tooShort++;
      return;
    }

    const pk = primaryKey(loc);
    const id = allocate(pk, i);
    const bpm = round2(positive(toNum(child(e, 'TEMPO')?.attrs.BPM)));
    const comment = str(info.COMMENT) ?? str(e.attrs.COMMENT);
    const keyRaw = str(info.KEY);

    const cues: Cue[] = [];
    const beatgrid: BeatgridMarker[] = [];
    for (const c of childrenNamed(e, 'CUE_V2')) {
      const startMs = toNum(c.attrs.START);
      if (startMs === undefined) continue;
      const startSec = startMs / 1000;
      if (c.attrs.TYPE === '4') {
        const gridBpm = positive(toNum(child(c, 'GRID')?.attrs.BPM)) ?? bpm;
        if (gridBpm) beatgrid.push({ startSec, bpm: gridBpm });
        continue;
      }
      const hot = toInt(c.attrs.HOTCUE);
      const len = toNum(c.attrs.LEN) ?? 0;
      const name = str(c.attrs.NAME);
      cues.push({
        type: CUE_TYPE[c.attrs.TYPE ?? '0'] ?? 'cue',
        hotcue: hot !== undefined && hot >= 0 ? hot : null,
        startSec,
        ...(len > 0 ? { endSec: (startMs + len) / 1000 } : {}),
        ...(name && name !== 'n.n.' ? { name } : {}),
      });
    }

    const fileSizeKb = positive(toNum(info.FILESIZE));
    tracks.push({
      id,
      title: str(e.attrs.TITLE) ?? titleFromPath(location) ?? 'Untitled',
      artist: str(e.attrs.ARTIST) ?? '',
      album: str(child(e, 'ALBUM')?.attrs.TITLE),
      genre: str(info.GENRE),
      label: str(info.LABEL),
      remixer: str(info.REMIXER),
      mix: str(info.MIX),
      composer: str(info.PRODUCER),
      comment,
      bpm,
      keyRaw,
      camelot:
        toCamelot(keyRaw) ?? camelotFromTraktorValue(toInt(child(e, 'MUSICAL_KEY')?.attrs.VALUE)) ?? camelotFromText(comment),
      energy: energyFromText(comment),
      durationSec,
      bitrateKbps: positive(toNum(info.BITRATE)) !== undefined ? Math.round(toNum(info.BITRATE)! / 1000) : undefined,
      fileSizeBytes: fileSizeKb !== undefined ? Math.round(fileSizeKb * 1024) : undefined,
      fileType: fileTypeOf(location),
      year: yearOf(info.RELEASE_DATE),
      dateAdded: isoDate(info.IMPORT_DATE),
      lastPlayed: isoDate(info.LAST_PLAYED),
      playCount: toInt(info.PLAYCOUNT),
      rating: ratingFrom255(toInt(info.RANKING)),
      location,
      ...(loc?.attrs.VOLUME && !/^[A-Za-z]:$/.test(loc.attrs.VOLUME) ? { volume: loc.attrs.VOLUME } : {}),
      cues,
      beatgrid,
    });
    if (pk) byKey.set(pk, id);
  });

  if (!tracks.length) {
    throw new LibraryError('empty', '곡 길이의 트랙을 찾지 못했습니다. 전체 Track Collection을 내보낸 뒤 다시 시도해 주세요.');
  }

  const playlists: Playlist[] = [];
  const walk = (node: XmlNode, path: string[]) => {
    for (const c of childrenNamed(child(node, 'SUBNODES'), 'NODE')) {
      const name = str(c.attrs.NAME) ?? '이름 없음';
      if (c.attrs.TYPE === 'FOLDER') {
        walk(c, [...path, name]);
      } else if (c.attrs.TYPE === 'PLAYLIST') {
        const trackIds: string[] = [];
        for (const en of childrenNamed(child(c, 'PLAYLIST'), 'ENTRY')) {
          const pk = child(en, 'PRIMARYKEY');
          if (pk?.attrs.TYPE !== 'TRACK') continue;
          const id = byKey.get(pk.attrs.KEY ?? '');
          if (id) trackIds.push(id);
        }
        playlists.push({ id: `pl${playlists.length}`, name, path, trackIds });
      }
      // SMARTLIST 등은 규칙만 있고 트랙 목록이 없어서 건너뛴다.
    }
  };
  const plRoot = child(child(root, 'PLAYLISTS'), 'NODE');
  if (plRoot) walk(plRoot, []);

  const head = child(root, 'HEAD');
  return {
    platform: 'traktor',
    appVersion: str(root.attrs.VERSION) ? `NML ${root.attrs.VERSION}` : str(head?.attrs.PROGRAM),
    tracks,
    playlists,
    skipped,
    warnings: [],
  };
}
