/**
 * Traktor NML 내보내기. 곡 정보·큐·비트그리드·키·플레이리스트를 담는다.
 * Traktor › File › Import Another Collection(또는 플레이리스트 우클릭 › Import Playlist)으로 가져온다.
 *
 * 경로: Traktor는 VOLUME + DIR("/:" 구분) + FILE로 곡을 찾는다.
 *   윈도우 "D:/Music/a.mp3"            → VOLUME="D:"            DIR="/:Music/:"
 *   macOS  "/Users/me/a.mp3"           → VOLUME="Macintosh HD"  DIR="/:Users/:me/:"   (볼륨 이름은 바꿀 수 있음)
 *   macOS  "/Volumes/USB/Music/a.mp3"  → VOLUME="USB"           DIR="/:Music/:"
 */
import { camelotFromPitchClass, parseCamelot } from '../library/keys';
import type { Cue, Track } from '../library/types';
import type { ExportPlaylist, ExportResult } from './index';

export interface TraktorExportOptions {
  /** 맨 위 폴더 이름. 없으면 $ROOT 바로 아래 */
  folder?: string;
  /** macOS 시동 디스크 이름(곡에 Traktor 볼륨 정보가 없을 때) */
  macVolume?: string;
}

// 카멜롯 → Traktor MUSICAL_KEY VALUE(0~11 장조 C부터, 12~23 단조 Cm부터). 파서와 같은 표에서 거꾸로 만든다
const PITCH: Record<string, number> = {};
for (let i = 0; i < 12; i++) {
  PITCH[camelotFromPitchClass(i, false)] = i;
  PITCH[camelotFromPitchClass(i, true)] = 12 + i;
}
/** Traktor INFO KEY에 쓰는 표기(Open Key 대신 음이름) */
const KEY_TEXT = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

export function traktorKeyValue(camelot: string | undefined): number | undefined {
  if (!camelot || !parseCamelot(camelot)) return undefined;
  return PITCH[camelot.toUpperCase()];
}

function attr(v: string | number): string {
  return String(v)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/[\r\n\t]/g, ' ')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '');
}

const attrs = (list: [string, string | number | undefined][]) =>
  list
    .filter(([, v]) => v !== undefined && v !== '')
    .map(([k, v]) => `${k}="${attr(v!)}"`)
    .join(' ');

/** 경로 → Traktor LOCATION 세 칸 */
export function traktorLocation(path: string, volume?: string, macVolume = 'Macintosh HD'): { VOLUME: string; DIR: string; FILE: string } {
  const p = path.replace(/\\/g, '/');
  const i = p.lastIndexOf('/');
  const file = p.slice(i + 1);
  let dir = p.slice(0, i + 1);
  let vol: string;
  const drive = dir.match(/^([A-Za-z]:)\//);
  if (drive) {
    vol = drive[1].toUpperCase();
    dir = dir.slice(2);
  } else {
    const ext = dir.match(/^\/Volumes\/([^/]+)\//);
    if (ext && !volume) {
      vol = ext[1];
      dir = dir.slice(ext[0].length - 1);
    } else vol = volume ?? macVolume;
  }
  if (!dir.startsWith('/')) dir = `/${dir}`;
  return { VOLUME: vol, DIR: dir.replace(/\//g, '/:'), FILE: file };
}

const ymd = (iso: string | undefined) => {
  const m = iso?.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[1]}/${Number(m[2])}/${Number(m[3])}` : undefined;
};

const CUE_TYPE: Record<Cue['type'], number> = { cue: 0, 'fade-in': 1, 'fade-out': 2, load: 3, loop: 5 };

function cueXml(c: Cue, order: number): string {
  const loop = c.type === 'loop' && c.endSec !== undefined;
  const type = loop ? 5 : c.type === 'loop' ? 0 : CUE_TYPE[c.type];
  const len = loop ? (c.endSec! - c.startSec) * 1000 : 0;
  return `<CUE_V2 ${attrs([
    ['NAME', c.name || 'n.n.'],
    ['DISPL_ORDER', order],
    ['TYPE', type],
    ['START', (c.startSec * 1000).toFixed(6)],
    ['LEN', len.toFixed(6)],
    ['REPEATS', -1],
    ['HOTCUE', c.hotcue ?? -1],
  ])}></CUE_V2>`;
}

function entryXml(t: Track, loc: { VOLUME: string; DIR: string; FILE: string }): string {
  const keyVal = traktorKeyValue(t.camelot);
  const info = attrs([
    ['BITRATE', t.bitrateKbps ? Math.round(t.bitrateKbps * 1000) : undefined],
    ['GENRE', t.genre],
    ['LABEL', t.label],
    ['COMMENT', t.comment],
    ['REMIXER', t.remixer],
    ['MIX', t.mix],
    ['PRODUCER', t.composer],
    ['KEY', keyVal !== undefined ? `${KEY_TEXT[keyVal % 12]}${keyVal >= 12 ? 'm' : ''}` : undefined],
    ['PLAYCOUNT', t.playCount],
    ['RANKING', t.rating ? Math.round(t.rating) * 51 : undefined],
    ['PLAYTIME', t.durationSec !== undefined ? Math.round(t.durationSec) : undefined],
    ['PLAYTIME_FLOAT', t.durationSec !== undefined ? t.durationSec.toFixed(6) : undefined],
    ['IMPORT_DATE', ymd(t.dateAdded)],
    ['LAST_PLAYED', ymd(t.lastPlayed)],
    ['RELEASE_DATE', t.year ? `${t.year}/1/1` : undefined],
    ['FILESIZE', t.fileSizeBytes ? Math.round(t.fileSizeBytes / 1024) : undefined],
  ]);
  const grid = t.beatgrid.map((g) =>
    `<CUE_V2 ${attrs([['NAME', 'AutoGrid'], ['DISPL_ORDER', 0], ['TYPE', 4], ['START', (g.startSec * 1000).toFixed(6)], ['LEN', '0.000000'], ['REPEATS', -1], ['HOTCUE', -1]])}></CUE_V2>`,
  );
  const cues = t.cues.map((c, i) => cueXml(c, i));
  return [
    `<ENTRY ${attrs([['TITLE', t.title], ['ARTIST', t.artist]])}>`,
    `<LOCATION ${attrs([['DIR', loc.DIR], ['FILE', loc.FILE], ['VOLUME', loc.VOLUME], ['VOLUMEID', '']])}></LOCATION>`,
    t.album ? `<ALBUM ${attrs([['TITLE', t.album]])}></ALBUM>` : '',
    `<INFO ${info}></INFO>`,
    t.bpm ? `<TEMPO BPM="${t.bpm.toFixed(6)}" BPM_QUALITY="100.000000"></TEMPO>` : '',
    keyVal !== undefined ? `<MUSICAL_KEY VALUE="${keyVal}"></MUSICAL_KEY>` : '',
    ...grid,
    ...cues,
    '</ENTRY>',
  ]
    .filter(Boolean)
    .join('\n');
}

let uuidN = 0;
const uuid = () => `${Date.now().toString(16)}${(uuidN++).toString(16).padStart(6, '0')}`.padEnd(32, '0').slice(0, 32);

export function toTraktorNml(
  playlists: ExportPlaylist[],
  tracks: Track[] | Map<string, Track>,
  opts: TraktorExportOptions = {},
): ExportResult & { defaultVolume: number } {
  let defaultVolume = 0;
  const byId = tracks instanceof Map ? tracks : new Map(tracks.map((t) => [t.id, t]));
  const keyOf = new Map<string, string>();
  const entries: string[] = [];
  const skippedIds = new Set<string>();

  const nodes = playlists.map((pl) => {
    const keys: string[] = [];
    for (const id of pl.trackIds) {
      const t = byId.get(id);
      if (!t) continue;
      if (!t.location) {
        skippedIds.add(id);
        continue;
      }
      let k = keyOf.get(id);
      if (!k) {
        const loc = traktorLocation(t.location, t.volume, opts.macVolume);
        // macOS 시동 디스크 경로인데 볼륨 이름을 몰라서 기본값을 쓴 곡
        if (!t.volume && t.location.startsWith('/') && !t.location.startsWith('/Volumes/')) defaultVolume++;
        k = `${loc.VOLUME}${loc.DIR}${loc.FILE}`;
        keyOf.set(id, k);
        entries.push(entryXml(t, loc));
      }
      keys.push(`<ENTRY><PRIMARYKEY TYPE="TRACK" KEY="${attr(k)}"></PRIMARYKEY></ENTRY>`);
    }
    return {
      path: pl.path ?? [],
      xml: `<NODE TYPE="PLAYLIST" NAME="${attr(pl.name)}"><PLAYLIST ENTRIES="${keys.length}" TYPE="LIST" UUID="${uuid()}">\n${keys.join('\n')}\n</PLAYLIST></NODE>`,
    };
  });

  const folder = (name: string, children: string[]) =>
    `<NODE TYPE="FOLDER" NAME="${attr(name)}"><SUBNODES COUNT="${children.length}">\n${children.join('\n')}\n</SUBNODES></NODE>`;
  const tree = (list: { path: string[]; xml: string }[], depth: number): string[] => {
    const out: ({ xml: string } | { f: string })[] = [];
    const groups = new Map<string, { path: string[]; xml: string }[]>();
    for (const n of list) {
      if (n.path.length <= depth) out.push({ xml: n.xml });
      else {
        const name = n.path[depth];
        if (!groups.has(name)) {
          groups.set(name, []);
          out.push({ f: name });
        }
        groups.get(name)!.push(n);
      }
    }
    return out.map((o) => ('xml' in o ? o.xml : folder(o.f, tree(groups.get(o.f)!, depth + 1))));
  };
  const top = tree(nodes, 0);
  const rootChildren = opts.folder ? [folder(opts.folder, top)] : top;

  const text = `<?xml version="1.0" encoding="UTF-8" standalone="no" ?>
<NML VERSION="19"><HEAD COMPANY="www.native-instruments.com" PROGRAM="Traktor"></HEAD>
<MUSICFOLDERS></MUSICFOLDERS>
<COLLECTION ENTRIES="${entries.length}">
${entries.join('\n')}
</COLLECTION>
<SETS ENTRIES="0"></SETS>
<PLAYLISTS>${folder('$ROOT', rootChildren)}</PLAYLISTS>
</NML>
`;
  return { text, written: entries.length, skippedNoLocation: skippedIds.size, defaultVolume };
}
