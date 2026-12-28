/**
 * 태그 정리 규칙(lib/tidy)을 폴더 안 파일의 태그에 그대로 적용한다.
 * 파일에는 "믹스" 칸이 없으므로 제목에서 믹스를 떼는 규칙은 쓰지 않는다(떼면 그 내용이 사라진다).
 * 리믹서 분리는 제목 괄호 안의 믹스 이름을 보고 리믹서 칸만 채운다.
 */
import type { CurrentTags, TagEdits, TextField } from '../audio/tag-write';
import type { Track } from '../library/types';
import { splitMixFromTitle, tidyTrack, type Change as TidyChange, type TidyOptions, type TidyRule } from '../tidy';
import type { FileTags } from './rename';

/** 파일에 쓸 수 없는 규칙 */
export const FILE_SKIP_RULES: ReadonlySet<TidyRule> = new Set(['mix']);

/** 파일 태그 → 정리 규칙에 넣을 곡(id = 폴더 안 경로) */
export function fileTrack(path: string, name: string, t: FileTags): Track {
  return {
    id: path,
    title: t.title ?? '',
    artist: t.artist ?? '',
    album: t.album, genre: t.genre, label: t.label, remixer: t.remixer, comment: t.comment,
    mix: t.title ? splitMixFromTitle(t.title).mix : undefined,
    fileType: (/\.([^.]+)$/.exec(name)?.[1] ?? '').toLowerCase(),
    cues: [], beatgrid: [],
  };
}

/** 파일마다 정리안. 믹스 칸 변경은 버린다 */
export function tidyFiles(files: { path: string; name: string; tags: FileTags }[], o: TidyOptions): TidyChange[] {
  const rules = new Set([...o.rules].filter((r) => !FILE_SKIP_RULES.has(r)));
  return files.flatMap((f) => tidyTrack(fileTrack(f.path, f.name, f.tags), { ...o, rules }).filter((c) => c.field !== 'mix'));
}

/** 고른 정리안 → 파일별 태그 변경(지금 값 + 바꿀 값) */
export function toTagEdits(changes: TidyChange[], tagsOf: (path: string) => FileTags | undefined): { path: string; before: CurrentTags; after: TagEdits }[] {
  const by = new Map<string, TidyChange[]>();
  for (const c of changes) (by.get(c.trackId) ?? by.set(c.trackId, []).get(c.trackId)!).push(c);
  return [...by].map(([path, list]) => {
    const t = tagsOf(path) ?? {};
    const text: Partial<Record<TextField, string>> = {};
    const before: CurrentTags = {};
    for (const c of list) {
      const f = c.field as TextField;
      text[f] = c.to;
      before[f] = t[f];
    }
    return { path, before, after: { text } };
  });
}
