/**
 * Rekordbox "Export Collection in xml format" 파서.
 *
 * <DJ_PLAYLISTS>
 *   <PRODUCT Name Version/>
 *   <COLLECTION><TRACK TrackID Name Artist … Location Tonality AverageBpm>
 *     <TEMPO Inizio Bpm Metro Battito/>              비트그리드
 *     <POSITION_MARK Name Type Start End Num Red Green Blue/>  큐(Num -1 = 메모리 큐)
 *   </TRACK></COLLECTION>
 *   <PLAYLISTS><NODE Type="0" Name="ROOT"> 폴더(Type 0) / 플레이리스트(Type 1, KeyType 0=TrackID 1=Location)
 */
import { camelotFromText, energyFromText, toCamelot } from '../keys';
import type { BeatgridMarker, Cue, CueType, ParsedLibrary, Playlist, ResolvedOptions, Track } from '../types';
import { LibraryError } from '../types';
import {
  fileTypeOf,
  fileUrlToPath,
  idAllocator,
  isTooShort,
  isoDate,
  newSkipCounts,
  positive,
  ratingFrom255,
  rgbHex,
  round2,
  str,
  titleFromPath,
  toInt,
  toNum,
  yearOf,
} from '../util';
import { child, childrenNamed, type XmlNode } from '../xml';

const CUE_TYPE: Record<string, CueType> = { '0': 'cue', '1': 'fade-in', '2': 'fade-out', '3': 'load', '4': 'loop' };

/** Rekordbox에 기본으로 들어 있는 샘플러 소리와 데모 트랙. */
const BUILT_IN = /PioneerDJ[\\/](Sampler|Demo Tracks)[\\/]/i;

export function parseRekordbox(root: XmlNode, opts: ResolvedOptions): ParsedLibrary {
  const product = child(root, 'PRODUCT');
  const trackNodes = childrenNamed(child(root, 'COLLECTION'), 'TRACK');
  if (!trackNodes.length) {
    throw new LibraryError(
      'empty',
      'Rekordbox 파일에 트랙이 없습니다. Rekordbox에서 File › Export Collection in xml format으로 내보낸 파일인지 확인해 주세요.',
    );
  }

  const skipped = newSkipCounts();
  const tracks: Track[] = [];
  const allocate = idAllocator();
  const byTrackId = new Map<string, string>();
  const byLocation = new Map<string, string>();

  trackNodes.forEach((n, i) => {
    const a = n.attrs;
    const location = fileUrlToPath(a.Location);
    const durationSec = positive(toNum(a.TotalTime));
    if (location && BUILT_IN.test(location)) {
      skipped.builtIn++;
      return;
    }
    if (isTooShort(durationSec, opts)) {
      skipped.tooShort++;
      return;
    }

    const id = allocate(a.TrackID, i);
    const comment = str(a.Comments);
    const keyRaw = str(a.Tonality);

    const cues: Cue[] = [];
    for (const pm of childrenNamed(n, 'POSITION_MARK')) {
      const start = toNum(pm.attrs.Start);
      if (start === undefined) continue;
      const num = toInt(pm.attrs.Num);
      const end = toNum(pm.attrs.End);
      cues.push({
        type: CUE_TYPE[pm.attrs.Type ?? '0'] ?? 'cue',
        hotcue: num !== undefined && num >= 0 ? num : null,
        startSec: start,
        ...(end !== undefined ? { endSec: end } : {}),
        ...(str(pm.attrs.Name) ? { name: str(pm.attrs.Name) } : {}),
        ...(pm.attrs.Red !== undefined
          ? { color: rgbHex(toNum(pm.attrs.Red), toNum(pm.attrs.Green), toNum(pm.attrs.Blue)) }
          : {}),
      });
    }

    const beatgrid: BeatgridMarker[] = [];
    for (const t of childrenNamed(n, 'TEMPO')) {
      const start = toNum(t.attrs.Inizio);
      const bpm = positive(toNum(t.attrs.Bpm));
      if (start === undefined || bpm === undefined) continue;
      const beat = toInt(t.attrs.Battito);
      beatgrid.push({ startSec: start, bpm, ...(beat ? { beatInBar: beat } : {}) });
    }

    tracks.push({
      id,
      title: str(a.Name) ?? titleFromPath(location) ?? 'Untitled',
      artist: str(a.Artist) ?? '',
      album: str(a.Album),
      genre: str(a.Genre),
      label: str(a.Label),
      remixer: str(a.Remixer),
      mix: str(a.Mix),
      composer: str(a.Composer),
      grouping: str(a.Grouping),
      comment,
      bpm: round2(positive(toNum(a.AverageBpm))),
      keyRaw,
      camelot: toCamelot(keyRaw) ?? camelotFromText(comment),
      energy: energyFromText(comment),
      durationSec,
      bitrateKbps: positive(toNum(a.BitRate)),
      sampleRateHz: positive(toNum(a.SampleRate)),
      fileSizeBytes: positive(toNum(a.Size)),
      fileType: fileTypeOf(location, a.Kind),
      year: yearOf(a.Year),
      dateAdded: isoDate(a.DateAdded),
      playCount: toInt(a.PlayCount),
      rating: ratingFrom255(toInt(a.Rating)),
      location,
      cues,
      beatgrid,
    });
    if (a.TrackID && !byTrackId.has(a.TrackID)) byTrackId.set(a.TrackID, id);
    if (a.Location) byLocation.set(a.Location, id);
    if (location) byLocation.set(location, id);
  });

  if (!tracks.length) {
    throw new LibraryError(
      'empty',
      'Rekordbox 기본 데모 트랙과 샘플만 들어 있습니다. 전체 컬렉션을 내보낸 뒤 다시 시도해 주세요.',
    );
  }

  const playlists: Playlist[] = [];
  const walk = (node: XmlNode, path: string[]) => {
    for (const c of childrenNamed(node, 'NODE')) {
      const name = str(c.attrs.Name) ?? '이름 없음';
      if (c.attrs.Type === '1') {
        const byLoc = c.attrs.KeyType === '1';
        const trackIds: string[] = [];
        for (const t of childrenNamed(c, 'TRACK')) {
          const key = t.attrs.Key ?? '';
          const id = byLoc ? (byLocation.get(key) ?? byLocation.get(fileUrlToPath(key) ?? '')) : byTrackId.get(key);
          if (id) trackIds.push(id);
        }
        playlists.push({ id: `pl${playlists.length}`, name, path, trackIds });
      } else {
        walk(c, [...path, name]);
      }
    }
  };
  const plRoot = child(child(root, 'PLAYLISTS'), 'NODE');
  if (plRoot) walk(plRoot, []);

  return {
    platform: 'rekordbox',
    appVersion: str(product?.attrs.Version),
    tracks,
    playlists,
    skipped,
    warnings: [],
  };
}
