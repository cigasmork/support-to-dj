/**
 * 플레이리스트 내보내기.
 * - m3u8: 모든 DJ 앱이 읽는다. 파일 경로 목록이라 플레이리스트만 담긴다.
 * - Rekordbox XML: 트랙 정보·큐 포인트·비트그리드·플레이리스트를 담는다.
 *   Rekordbox › 환경설정 › 고급 › 데이터베이스 › rekordbox xml에서 이 파일을 고르면
 *   왼쪽 트리의 "rekordbox xml" 아래에 플레이리스트가 보이고, 우클릭 › 컬렉션으로 가져오기로 가져온다.
 */
import { camelotToNoteName } from '../library/keys';
import type { Cue, CueType, Platform, Track } from '../library/types';

export interface ExportPlaylist {
  name: string;
  trackIds: string[];
  /** 이 플레이리스트를 넣을 하위 폴더(opts.folder 아래). 예: ['장르'] */
  path?: string[];
}

export interface ExportResult {
  text: string;
  /** 넣은 곡 수 */
  written: number;
  /** 파일 경로가 없어서 뺀 곡 수 */
  skippedNoLocation: number;
}

function lookup(tracks: Track[] | Map<string, Track>): Map<string, Track> {
  return tracks instanceof Map ? tracks : new Map(tracks.map((t) => [t.id, t]));
}

// ---------- m3u8 ----------

/** 곡 목록 → m3u8 텍스트. 경로는 원래 라이브러리에 적힌 그대로 쓴다. */
export function toM3u8(name: string, list: Track[]): ExportResult {
  const lines = ['#EXTM3U', `#PLAYLIST:${oneLine(name)}`];
  let written = 0;
  let skipped = 0;
  for (const t of list) {
    if (!t.location) {
      skipped++;
      continue;
    }
    const who = t.artist ? `${t.artist} - ${t.title}` : t.title;
    lines.push(`#EXTINF:${t.durationSec ? Math.round(t.durationSec) : -1},${oneLine(who)}`);
    lines.push(t.location);
    written++;
  }
  return { text: lines.join('\n') + '\n', written, skippedNoLocation: skipped };
}

const oneLine = (s: string) => s.replace(/[\r\n]+/g, ' ');

// ---------- Rekordbox XML ----------

const CUE_TYPE_NUM: Record<CueType, string> = { cue: '0', 'fade-in': '1', 'fade-out': '2', load: '3', loop: '4' };

const KIND: Record<string, string> = {
  mp3: 'MP3 File',
  wav: 'WAV File',
  aiff: 'AIFF File',
  flac: 'FLAC File',
  m4a: 'M4A File',
  aac: 'M4A File',
  ogg: 'OGG File',
};

function xmlAttr(v: string | number): string {
  return String(v)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/[\r\n\t]/g, ' ')
    // XML 1.0에서 쓸 수 없는 제어 문자는 뺀다
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '');
}

/**
 * 파일 경로 → Rekordbox가 쓰는 file:// URL.
 * "C:\Music\a b.mp3" → "file://localhost/C:/Music/a%20b.mp3", "/Users/me/x.mp3" → "file://localhost/Users/me/x.mp3"
 */
export function pathToFileUrl(path: string): string {
  const p = path.replace(/\\/g, '/');
  const segs = p.split('/');
  const enc = segs.map((s, i) => (i === 0 && /^[A-Za-z]:$/.test(s) ? s : encodeURIComponent(s)));
  const joined = enc.join('/');
  return `file://localhost${joined.startsWith('/') ? '' : '/'}${joined}`;
}

/** Rekordbox 별점(0~255, 별 하나 = 51) */
const rating255 = (r: number | undefined) => (r ? Math.round(r) * 51 : 0);

function cueXml(c: Cue): string {
  // 끝점이 없는 루프는 Rekordbox가 읽지 못하므로 일반 큐로 쓴다
  const loop = c.type === 'loop' && c.endSec !== undefined;
  const a: string[] = [
    `Name="${xmlAttr(c.name ?? '')}"`,
    `Type="${loop ? CUE_TYPE_NUM.loop : c.type === 'loop' ? CUE_TYPE_NUM.cue : CUE_TYPE_NUM[c.type]}"`,
    `Start="${c.startSec.toFixed(3)}"`,
  ];
  if (loop) a.push(`End="${c.endSec!.toFixed(3)}"`);
  a.push(`Num="${c.hotcue ?? -1}"`);
  if (c.hotcue !== null && c.color && /^#[0-9a-f]{6}$/i.test(c.color)) {
    const n = parseInt(c.color.slice(1), 16);
    a.push(`Red="${(n >> 16) & 255}" Green="${(n >> 8) & 255}" Blue="${n & 255}"`);
  }
  return `<POSITION_MARK ${a.join(' ')}/>`;
}

function trackXml(t: Track, trackId: number, sourcePlatform: Platform | undefined): string {
  const tonality = sourcePlatform === 'rekordbox' && t.keyRaw ? t.keyRaw : (camelotToNoteName(t.camelot) ?? '');
  const a: [string, string | number | undefined][] = [
    ['TrackID', trackId],
    ['Name', t.title],
    ['Artist', t.artist],
    ['Album', t.album],
    ['Genre', t.genre],
    ['Kind', t.fileType ? (KIND[t.fileType] ?? `${t.fileType.toUpperCase()} File`) : undefined],
    ['Size', t.fileSizeBytes],
    ['TotalTime', t.durationSec !== undefined ? Math.round(t.durationSec) : undefined],
    ['Year', t.year],
    ['AverageBpm', t.bpm !== undefined ? t.bpm.toFixed(2) : undefined],
    ['DateAdded', t.dateAdded],
    ['BitRate', t.bitrateKbps !== undefined ? Math.round(t.bitrateKbps) : undefined],
    ['SampleRate', t.sampleRateHz],
    ['Comments', t.comment],
    ['PlayCount', t.playCount],
    ['Rating', rating255(t.rating)],
    ['Location', pathToFileUrl(t.location!)],
    ['Remixer', t.remixer],
    ['Tonality', tonality],
    ['Label', t.label],
    ['Mix', t.mix],
    ['Grouping', t.grouping],
    ['Composer', t.composer],
  ];
  const attrs = a
    .filter(([, v]) => v !== undefined && v !== '')
    .map(([k, v]) => `${k}="${xmlAttr(v!)}"`)
    .join(' ');
  const grid = t.beatgrid
    .map(
      (g) =>
        `<TEMPO Inizio="${g.startSec.toFixed(3)}" Bpm="${g.bpm.toFixed(2)}" Metro="4/4" Battito="${g.beatInBar ?? 1}"/>`,
    )
    .join('');
  const cues = t.cues.map(cueXml).join('');
  return `<TRACK ${attrs}>${grid}${cues}</TRACK>`;
}

export interface RekordboxExportOptions {
  /** 원본 라이브러리 앱. Rekordbox면 키 문자열을 그대로 쓴다. */
  sourcePlatform?: Platform;
  /** 플레이리스트를 담을 폴더 이름. 없으면 맨 위에 둔다. */
  folder?: string;
}

/**
 * 플레이리스트들 → Rekordbox XML. 플레이리스트에 들어간 곡만 COLLECTION에 넣는다.
 * 파일 경로가 없는 곡은 Rekordbox가 찾을 수 없어서 뺀다.
 */
export function toRekordboxXml(
  playlists: ExportPlaylist[],
  tracks: Track[] | Map<string, Track>,
  opts: RekordboxExportOptions = {},
): ExportResult {
  const byId = lookup(tracks);
  const num = new Map<string, number>();
  const collection: string[] = [];
  let skipped = 0;
  const seenSkipped = new Set<string>();

  const nodes = playlists.map((pl) => {
    const keys: string[] = [];
    for (const id of pl.trackIds) {
      const t = byId.get(id);
      if (!t) continue;
      if (!t.location) {
        if (!seenSkipped.has(id)) {
          seenSkipped.add(id);
          skipped++;
        }
        continue;
      }
      let n = num.get(id);
      if (n === undefined) {
        n = num.size + 1;
        num.set(id, n);
        collection.push(trackXml(t, n, opts.sourcePlatform));
      }
      keys.push(`<TRACK Key="${n}"/>`);
    }
    return { path: pl.path ?? [], xml: `<NODE Name="${xmlAttr(pl.name)}" Type="1" KeyType="0" Entries="${keys.length}">${keys.join('')}</NODE>` };
  });

  const top = renderTree(nodes, 0);
  const inner = opts.folder ? folderXml(opts.folder, top) : top.join('\n');
  const rootCount = opts.folder ? 1 : top.length;

  const text = `<?xml version="1.0" encoding="UTF-8"?>
<DJ_PLAYLISTS Version="1.0.0">
<PRODUCT Name="crate reader" Version="0.1.0" Company=""/>
<COLLECTION Entries="${collection.length}">
${collection.join('\n')}
</COLLECTION>
<PLAYLISTS>
<NODE Type="0" Name="ROOT" Count="${rootCount}">
${inner}
</NODE>
</PLAYLISTS>
</DJ_PLAYLISTS>
`;
  return { text, written: num.size, skippedNoLocation: skipped };
}

const folderXml = (name: string, children: string[]) =>
  `<NODE Type="0" Name="${xmlAttr(name)}" Count="${children.length}">\n${children.join('\n')}\n</NODE>`;

/** 같은 경로끼리 폴더로 묶는다(처음 나온 순서 유지) */
function renderTree(nodes: { path: string[]; xml: string }[], depth: number): string[] {
  const out: ({ xml: string } | { folder: string })[] = [];
  const folders = new Map<string, { path: string[]; xml: string }[]>();
  for (const n of nodes) {
    if (n.path.length <= depth) {
      out.push({ xml: n.xml });
      continue;
    }
    const name = n.path[depth];
    let list = folders.get(name);
    if (!list) {
      folders.set(name, (list = []));
      out.push({ folder: name });
    }
    list.push(n);
  }
  return out.map((o) => ('xml' in o ? o.xml : folderXml(o.folder, renderTree(folders.get(o.folder)!, depth + 1))));
}

// ---------- 내려받기 ----------

/** 파일 이름에 쓸 수 없는 문자를 바꾼다. */
export function safeFileName(s: string): string {
  return s.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').trim().slice(0, 120) || 'playlist';
}

/** 브라우저에서 텍스트 파일을 내려받게 한다. */
export function downloadText(fileName: string, text: string, type = 'text/plain'): void {
  const blob = new Blob([text], { type: `${type};charset=utf-8` });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
