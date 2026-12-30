/**
 * "태그·장르 정리" 화면(라이브러리 기준)에서 고른 변경을 연 폴더의 음악 파일에 쓰기 위한 계획.
 * 라이브러리 곡 ↔ 폴더 안 파일은 경로로 잇는다(폴더 위치는 reconcile.guessPrefix로 추정).
 *
 * 파일에는 "믹스" 칸이 없다. 그래서 믹스 칸 변경은 버리고, 제목에서 믹스를 뗀 변경은 믹스를 뗀 것만 빼고 쓴다
 * (떼어 버리면 파일에서 그 정보가 사라진다).
 */
import type { CurrentTags, TagEdits, TextField } from '../audio/tag-write';
import type { Track } from '../library/types';
import { tidyTrack, type Change, type TidyField, type TidyOptions } from '../tidy';
import type { FolderEntry } from './folder';
import type { FileTags } from './rename';

const norm = (p: string) => p.replace(/\\/g, '/').normalize('NFC').toLowerCase();

/** 폴더 위치(prefix) 아래 라이브러리 곡 → 폴더 안 파일 */
export function trackFiles(tracks: Track[], entries: FolderEntry[], prefix: string): Map<string, FolderEntry> {
  const p = norm(/[\\/]$/.test(prefix) ? prefix : `${prefix}/`);
  const byPath = new Map(entries.map((e) => [norm(e.path), e]));
  const out = new Map<string, FolderEntry>();
  for (const t of tracks) {
    if (!t.location) continue;
    const loc = norm(t.location);
    if (!loc.startsWith(p)) continue;
    const e = byPath.get(loc.slice(p.length));
    if (e) out.set(t.id, e);
  }
  return out;
}

export interface FileEdit {
  track: Track;
  entry: FolderEntry;
  /** 파일에 쓸 값(칸 → 새 값) */
  text: Partial<Record<TextField, string>>;
  /** 라이브러리에서 본 바꾸기 전 값(파일 값과 비교용) */
  from: Partial<Record<TextField, string>>;
  /** 제목에서 믹스 떼기를 파일에는 쓰지 않았다 */
  keptMix: boolean;
}

export interface LibraryFilePlan {
  edits: FileEdit[];
  /** 고른 변경이 있는데 폴더에서 파일을 못 찾은 곡 */
  unmatched: Track[];
  /** 믹스 관련 변경뿐이라 파일에 쓸 게 없는 곡 수 */
  onlyMix: number;
}

/** 고른 변경 → 파일별 쓸 값 */
export function planLibraryWrite(tracks: Track[], chosen: Change[], o: TidyOptions, files: Map<string, FolderEntry>): LibraryFilePlan {
  const byId = new Map(tracks.map((t) => [t.id, t]));
  const by = new Map<string, Change[]>();
  for (const c of chosen) (by.get(c.trackId) ?? by.set(c.trackId, []).get(c.trackId)!).push(c);
  const plan: LibraryFilePlan = { edits: [], unmatched: [], onlyMix: 0 };
  for (const [id, list] of by) {
    const track = byId.get(id);
    if (!track) continue;
    const entry = files.get(id);
    if (!entry) { plan.unmatched.push(track); continue; }
    const text: FileEdit['text'] = {};
    const from: FileEdit['from'] = {};
    let keptMix = false;
    for (const c of list) {
      if (c.field === 'mix') continue;
      let to = c.to;
      if (c.field === 'title' && c.rules.includes('mix')) {
        keptMix = true;
        // 믹스 떼기만 빼고 같은 규칙으로 다시 정리한 제목
        const rules = new Set([...o.rules].filter((r) => r !== 'mix'));
        to = tidyTrack(track, { ...o, rules }).find((x) => x.field === 'title')?.to ?? c.from;
        if (to === c.from) continue;
      }
      const f = c.field as Exclude<TidyField, 'mix'>;
      text[f] = to;
      from[f] = c.from;
    }
    if (!Object.keys(text).length) { plan.onlyMix++; continue; }
    plan.edits.push({ track, entry, text, from, keptMix });
  }
  return plan;
}

export interface FileChange {
  edit: FileEdit;
  path: string;
  before: CurrentTags;
  after: TagEdits;
  /** 파일의 지금 값이 라이브러리 값과 다른 칸 */
  differs: { field: TextField; file: string; library: string }[];
  /** differs 중 건너뛴 칸 */
  skipped: TextField[];
}

/** 파일 태그를 읽은 뒤: 바꾸기 전 값을 채우고, 라이브러리와 파일이 다른 칸을 찾는다(skipDiffer면 그 칸은 쓰지 않는다) */
export function fileChanges(edits: FileEdit[], tagsOf: (e: FolderEntry) => FileTags | undefined, skipDiffer: boolean): FileChange[] {
  const out: FileChange[] = [];
  for (const edit of edits) {
    const tags = tagsOf(edit.entry);
    if (!tags) continue;
    const before: CurrentTags = {};
    const text: Partial<Record<TextField, string>> = {};
    const differs: FileChange['differs'] = [];
    const skipped: TextField[] = [];
    for (const [f, to] of Object.entries(edit.text) as [TextField, string][]) {
      const file = (tags[f] ?? '').trim();
      const library = (edit.from[f] ?? '').trim();
      before[f] = tags[f];
      // 파일이 이미 바꿀 값이면 다른 게 아니라 할 일이 없는 것
      if (file !== library && file !== to.trim()) {
        differs.push({ field: f, file, library });
        if (skipDiffer) { skipped.push(f); continue; }
      }
      text[f] = to;
    }
    out.push({ edit, path: edit.entry.path, before, after: { text }, differs, skipped });
  }
  return out;
}
