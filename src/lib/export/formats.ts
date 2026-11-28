/**
 * 내보내기 형식 네 가지를 한 곳에서: m3u8, Rekordbox XML, Traktor NML, Serato 크레이트.
 * 화면은 "무엇을(플레이리스트들) 내보낼지"만 정하고, 파일 만들기와 가져오는 법 안내는 여기서 한다.
 */
import type { Platform, Track } from '../library/types';
import { makeZip } from '../zip';
import { safeFileName, toM3u8, toRekordboxXml, type ExportPlaylist } from './index';
import { crateFileName, toSeratoCrate, toSeratoCratesZip } from './serato';
import { toTraktorNml } from './traktor';

export type ExportFormat = 'm3u8' | 'rekordbox' | 'traktor' | 'serato';

export const FORMAT_LABEL: Record<ExportFormat, string> = {
  m3u8: 'm3u8',
  rekordbox: 'Rekordbox XML',
  traktor: 'Traktor NML',
  serato: 'Serato 크레이트',
};

/** 곡 정보(큐·태그)까지 담기는 형식 */
export const CARRIES_TAGS: Record<ExportFormat, boolean> = { m3u8: false, rekordbox: true, traktor: true, serato: false };

export const ALL_FORMATS: ExportFormat[] = ['m3u8', 'rekordbox', 'traktor', 'serato'];

/** 라이브러리 앱에 맞는 형식을 앞으로 */
export function formatsFor(platform: Platform | undefined, allowed: ExportFormat[] = ALL_FORMATS): ExportFormat[] {
  const native: Partial<Record<Platform, ExportFormat>> = { rekordbox: 'rekordbox', traktor: 'traktor', serato: 'serato' };
  const first = platform ? native[platform] : undefined;
  return first && allowed.includes(first) ? [first, ...allowed.filter((f) => f !== first)] : allowed;
}

export interface ExportJob {
  /** 파일 이름 바탕(플레이리스트가 하나면 그 이름을 써도 된다) */
  baseName: string;
  playlists: ExportPlaylist[];
  tracks: Map<string, Track>;
  sourcePlatform: Platform;
  /** DJ 앱에서 담길 맨 위 폴더 이름 */
  folder?: string;
  /** Traktor: macOS 시동 디스크 이름 */
  macVolume?: string;
}

export interface ExportFile {
  fileName: string;
  data: string | Uint8Array;
  mime: string;
  written: number;
  skippedNoLocation: number;
  /** DJ 앱에서 가져오는 법 */
  howTo: string;
  /** 덧붙일 주의(여러 드라이브 등) */
  warn?: string;
  /** Traktor: 볼륨 이름을 기본값으로 쓴 곡 수 */
  defaultVolume?: number;
}

export function buildExport(format: ExportFormat, job: ExportJob): ExportFile {
  const one = job.playlists.length === 1;
  const base = safeFileName(job.baseName);
  switch (format) {
    case 'm3u8': {
      if (one) {
        const pl = job.playlists[0];
        const r = toM3u8(pl.name, pl.trackIds.map((id) => job.tracks.get(id)).filter((t): t is Track => !!t));
        return { fileName: `${base}.m3u8`, data: r.text, mime: 'audio/x-mpegurl', written: r.written, skippedNoLocation: r.skippedNoLocation, howTo: M3U_HOWTO };
      }
      const enc = new TextEncoder();
      const used = new Set<string>();
      const files: { name: string; data: Uint8Array }[] = [];
      const ids = new Set<string>();
      const skipped = new Set<string>();
      for (const pl of job.playlists) {
        const list = pl.trackIds.map((id) => job.tracks.get(id)).filter((t): t is Track => !!t);
        for (const t of list) (t.location ? ids : skipped).add(t.id);
        const r = toM3u8(pl.name, list);
        if (!r.written) continue;
        const dir = (pl.path ?? []).map(safeFileName).join('/');
        const stem = `${dir ? `${dir}/` : ''}${safeFileName(pl.name)}`;
        let name = `${stem}.m3u8`;
        for (let n = 2; used.has(name); n++) name = `${stem} (${n}).m3u8`;
        used.add(name);
        files.push({ name, data: enc.encode(r.text) });
      }
      return { fileName: `${base}.zip`, data: makeZip(files), mime: 'application/zip', written: ids.size, skippedNoLocation: skipped.size, howTo: M3U_HOWTO };
    }
    case 'rekordbox': {
      const r = toRekordboxXml(job.playlists, job.tracks, { sourcePlatform: job.sourcePlatform, folder: job.folder });
      return { fileName: `${base}.xml`, data: r.text, mime: 'application/xml', written: r.written, skippedNoLocation: r.skippedNoLocation, howTo: rekordboxHowTo(job.folder) };
    }
    case 'traktor': {
      const r = toTraktorNml(job.playlists, job.tracks, { folder: job.folder, macVolume: job.macVolume });
      return {
        fileName: `${base}.nml`,
        data: r.text,
        mime: 'application/xml',
        written: r.written,
        skippedNoLocation: r.skippedNoLocation,
        howTo: TRAKTOR_HOWTO,
        defaultVolume: r.defaultVolume,
      };
    }
    case 'serato': {
      if (one) {
        const pl = job.playlists[0];
        const r = toSeratoCrate(pl.trackIds.map((id) => job.tracks.get(id)).filter((t): t is Track => !!t));
        return {
          fileName: crateFileName(pl.name, [...(job.folder ? [job.folder] : []), ...(pl.path ?? [])]),
          data: r.bytes,
          mime: 'application/octet-stream',
          written: r.written,
          skippedNoLocation: r.skippedNoLocation,
          howTo: SERATO_HOWTO,
          warn: drivesWarn(r.drives),
        };
      }
      const r = toSeratoCratesZip(job.playlists, job.tracks, job.folder);
      return {
        fileName: `${base} (Serato).zip`,
        data: r.zip,
        mime: 'application/zip',
        written: r.written,
        skippedNoLocation: r.skippedNoLocation,
        howTo: SERATO_HOWTO,
        warn: drivesWarn(r.drives),
      };
    }
  }
}

const M3U_HOWTO = '어느 DJ 앱이든 m3u8 파일을 플레이리스트 목록으로 끌어다 놓으면 돼요. 곡 정보·큐는 담기지 않아요.';
const rekordboxHowTo = (folder?: string) =>
  `Rekordbox › 환경설정 › 고급 › rekordbox xml에서 이 파일을 고르면 왼쪽 "rekordbox xml"${folder ? ` › ${folder}` : ''} 아래에 보여요. 플레이리스트를 우클릭해 가져오세요.`;
const TRAKTOR_HOWTO =
  'Traktor › File › Import Another Collection으로 이 파일을 고르면 곡 정보·큐와 플레이리스트가 들어가요(이미 있는 곡은 정보가 합쳐져요). 플레이리스트만 원하면 Playlists 우클릭 › Import Playlist. 먼저 Traktor 컬렉션을 백업해 두세요.';
const SERATO_HOWTO =
  'Serato를 끈 뒤, 음악이 있는 드라이브의 _Serato_/Subcrates 폴더에 .crate 파일을 넣고 Serato를 켜세요(ZIP이면 압축을 풀어 Subcrates 안의 파일을 넣어요). 크레이트에는 곡 목록만 담겨요.';

function drivesWarn(drives: Set<string>): string | undefined {
  const named = [...drives].filter(Boolean);
  if (drives.size > 1) return `곡이 여러 드라이브(${[...drives].map((d) => d || '시동 디스크').join(', ')})에 있어요. Serato 크레이트는 드라이브마다 따로 있어서, 같은 드라이브의 곡만 보일 수 있어요.`;
  if (named.length === 1) return `곡이 ${named[0]} 드라이브에 있어요. 그 드라이브의 _Serato_/Subcrates 폴더에 넣으세요.`;
  return undefined;
}

export function downloadExport(f: ExportFile): void {
  const blob = typeof f.data === 'string' ? new Blob([f.data], { type: `${f.mime};charset=utf-8` }) : new Blob([f.data as BlobPart], { type: f.mime });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = f.fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
