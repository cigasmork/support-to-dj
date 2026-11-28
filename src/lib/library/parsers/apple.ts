/**
 * Apple Music / iTunes "Library.xml" (File › Library › Export Library) 파서. 형식은 plist.
 *
 * <plist><dict>
 *   <key>Tracks</key><dict> <key>123</key><dict>…트랙 속성…</dict> </dict>
 *   <key>Playlists</key><array> <dict> Name, Playlist Persistent ID, Parent Persistent ID,
 *                                      Folder, Master, Distinguished Kind, Playlist Items[{Track ID}] </dict> </array>
 * </dict></plist>
 * 키 필드가 없어서 코멘트·그룹 태그(Mixed In Key 형식)에서 Camelot을 찾는다.
 */
import { camelotFromText, energyFromText } from '../keys';
import type { ParsedLibrary, Playlist, ResolvedOptions, Track } from '../types';
import { LibraryError } from '../types';
import {
  fileTypeOf,
  fileUrlToPath,
  idAllocator,
  isTooShort,
  isoDate,
  newSkipCounts,
  positive,
  round2,
  str,
  titleFromPath,
  toInt,
  toNum,
  yearOf,
} from '../util';
import { child, type XmlNode } from '../xml';

type PlistValue = string | number | boolean | PlistValue[] | { [k: string]: PlistValue };
type PlistDict = { [k: string]: PlistValue };

function plistValue(n: XmlNode): PlistValue {
  switch (n.name) {
    case 'dict': {
      const o: PlistDict = {};
      const c = n.children;
      for (let i = 0; i < c.length; i++) {
        if (c[i].name !== 'key') continue;
        const v = c[i + 1];
        if (v && v.name !== 'key') {
          o[c[i].text] = plistValue(v);
          i++;
        }
      }
      return o;
    }
    case 'array':
      return n.children.map(plistValue);
    case 'integer':
    case 'real':
      return Number(n.text);
    case 'true':
      return true;
    case 'false':
      return false;
    default:
      return n.text; // string, date, data
  }
}

const isDict = (v: PlistValue | undefined): v is PlistDict => typeof v === 'object' && v !== null && !Array.isArray(v);
const asStr = (v: PlistValue | undefined) => (typeof v === 'string' || typeof v === 'number' ? String(v) : undefined);
const asNum = (v: PlistValue | undefined) => (typeof v === 'number' ? v : toNum(asStr(v)));

export function parseApple(root: XmlNode, opts: ResolvedOptions): ParsedLibrary {
  const topNode = child(root, 'dict');
  const top = topNode ? plistValue(topNode) : undefined;
  if (!isDict(top) || !isDict(top.Tracks)) {
    throw new LibraryError(
      'empty',
      'Apple Music 파일에서 트랙을 찾지 못했습니다. 미디어 보관함 › 보관함 내보내기(File › Library › Export Library)로 다시 내보내 주세요.',
    );
  }

  const skipped = newSkipCounts();
  const tracks: Track[] = [];
  const allocate = idAllocator();
  const byAppleId = new Map<string, string>();

  Object.values(top.Tracks).forEach((d, i) => {
    if (!isDict(d)) return;
    if (d['Podcast'] || d['Movie'] || d['TV Show'] || d['Music Video'] || d['Has Video'] || d['Audiobook']) {
      skipped.nonMusic++;
      return;
    }
    const location = fileUrlToPath(asStr(d['Location']));
    if (!location) {
      skipped.notLocal++; // Apple Music 스트리밍 등 로컬 파일이 없는 항목
      return;
    }
    const totalMs = asNum(d['Total Time']);
    const durationSec = totalMs !== undefined && totalMs > 0 ? Math.round(totalMs / 10) / 100 : undefined;
    if (isTooShort(durationSec, opts)) {
      skipped.tooShort++;
      return;
    }

    const appleId = asStr(d['Track ID']);
    const comment = str(asStr(d['Comments']));
    const grouping = str(asStr(d['Grouping']));
    const rating = d['Rating Computed'] ? undefined : asNum(d['Rating']);
    const camelot = camelotFromText(comment) ?? camelotFromText(grouping);
    const id = allocate(appleId, i);

    tracks.push({
      id,
      title: str(asStr(d['Name'])) ?? titleFromPath(location) ?? 'Untitled',
      artist: str(asStr(d['Artist'])) ?? str(asStr(d['Album Artist'])) ?? '',
      album: str(asStr(d['Album'])),
      genre: str(asStr(d['Genre'])),
      composer: str(asStr(d['Composer'])),
      grouping,
      comment,
      bpm: round2(positive(asNum(d['BPM']))),
      keyRaw: camelot,
      camelot,
      energy: energyFromText(comment) ?? energyFromText(grouping),
      durationSec,
      bitrateKbps: positive(asNum(d['Bit Rate'])),
      sampleRateHz: positive(asNum(d['Sample Rate'])),
      fileSizeBytes: positive(asNum(d['Size'])),
      fileType: fileTypeOf(location, asStr(d['Kind'])),
      year: yearOf(asNum(d['Year'])),
      dateAdded: isoDate(asStr(d['Date Added'])),
      lastPlayed: isoDate(asStr(d['Play Date UTC'])),
      playCount: toInt(asNum(d['Play Count']) ?? 0),
      rating: rating !== undefined && rating > 0 ? Math.min(5, Math.round(rating / 20)) : undefined,
      location,
      cues: [],
      beatgrid: [],
    });
    if (appleId) byAppleId.set(appleId, id);
  });

  if (!tracks.length) throw new LibraryError('empty', 'Apple Music 파일에서 로컬 음악 트랙을 찾지 못했습니다.');

  // 플레이리스트: 폴더 계층은 Parent Persistent ID로 따라간다.
  const rawLists = Array.isArray(top.Playlists) ? top.Playlists.filter(isDict) : [];
  const folderById = new Map<string, PlistDict>();
  for (const p of rawLists) {
    const pid = asStr(p['Playlist Persistent ID']);
    if (pid && p['Folder']) folderById.set(pid, p);
  }
  const folderPath = (p: PlistDict): string[] => {
    const out: string[] = [];
    const seen = new Set<string>();
    let parent = asStr(p['Parent Persistent ID']);
    while (parent && !seen.has(parent)) {
      seen.add(parent);
      const f = folderById.get(parent);
      if (!f) break;
      out.unshift(str(asStr(f['Name'])) ?? '폴더');
      parent = asStr(f['Parent Persistent ID']);
    }
    return out;
  };

  const playlists: Playlist[] = [];
  for (const p of rawLists) {
    if (p['Master'] || p['Distinguished Kind'] !== undefined || p['Folder'] || p['Visible'] === false) continue;
    const items = Array.isArray(p['Playlist Items']) ? p['Playlist Items'] : [];
    const trackIds: string[] = [];
    for (const it of items) {
      if (!isDict(it)) continue;
      const id = byAppleId.get(asStr(it['Track ID']) ?? '');
      if (id) trackIds.push(id);
    }
    playlists.push({ id: `pl${playlists.length}`, name: str(asStr(p['Name'])) ?? '이름 없음', path: folderPath(p), trackIds });
  }

  return {
    platform: 'apple',
    appVersion: str(asStr(top['Application Version'])),
    tracks,
    playlists,
    skipped,
    warnings: tracks.some((t) => t.camelot)
      ? []
      : ['Apple Music 보관함에는 키 정보가 없습니다. 코멘트에 "8A"처럼 적혀 있으면 키로 인식합니다.'],
  };
}
