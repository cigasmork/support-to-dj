import { describe, expect, it } from 'vitest';
import type { Track } from '../../library/types';
import { tidyLibrary, type TidyRule } from '../../tidy';
import type { DirHandleLike, FolderEntry } from '../folder';
import { fileChanges, planLibraryWrite, trackFiles } from '../library-write';

const parent = { kind: 'directory', name: 'Music' } as unknown as DirHandleLike;
const entry = (path: string): FolderEntry => {
  const name = path.split('/').pop()!;
  return { path, name, size: 100, lastModified: 1, parent, handle: { kind: 'file', name, getFile: async () => new File([], name) } };
};
const track = (id: string, location: string | undefined, p: Partial<Track> = {}): Track => ({ id, title: id, artist: '', cues: [], beatgrid: [], location, ...p });
const opts = (rules: TidyRule[]) => ({ rules: new Set(rules), genreMap: new Map<string, string>() });

describe('라이브러리 정리 → 음악 파일', () => {
  const entries = [entry('House/01 - Glue.mp3'), entry('House/b.flac')];
  const tracks = [
    track('a', 'C:\\Music\\House\\01 - Glue.mp3', { title: '01 - Glue', artist: 'Bicep' }),
    track('b', 'C:\\Music\\house\\B.flac', { title: 'Opus  (Four Tet Remix)', artist: 'Eric Prydz' }),
    track('c', 'C:\\Music\\Gone\\c.mp3', { title: '02 - Lost', artist: 'X' }),
    track('d', 'D:\\Other\\d.mp3', { title: '03 - Far', artist: 'Y' }),
  ];

  it('폴더 위치 아래 곡만 파일과 잇는다(대소문자·구분자 무시)', () => {
    const m = trackFiles(tracks, entries, 'C:\\Music\\');
    expect([...m].map(([id, e]) => [id, e.path])).toEqual([['a', 'House/01 - Glue.mp3'], ['b', 'House/b.flac']]);
  });

  it('고른 변경을 파일별로 묶고, 파일을 못 찾은 곡은 따로 둔다', () => {
    const o = opts(['number', 'space']);
    const chosen = tidyLibrary(tracks, o);
    const plan = planLibraryWrite(tracks, chosen, o, trackFiles(tracks, entries, 'C:\\Music'));
    expect(plan.edits.map((e) => [e.track.id, e.text])).toEqual([['a', { title: 'Glue' }], ['b', { title: 'Opus (Four Tet Remix)' }]]);
    expect(plan.unmatched.map((t) => t.id).sort()).toEqual(['c', 'd']);
  });

  it('믹스 떼기는 파일에 쓰지 않는다: 제목에 믹스를 남기고 리믹서는 쓴다', () => {
    const o = opts(['space', 'mix', 'remixer']);
    const chosen = tidyLibrary(tracks, o);
    expect(chosen.some((c) => c.trackId === 'b' && c.field === 'mix')).toBe(true);
    const plan = planLibraryWrite(tracks, chosen, o, trackFiles(tracks, entries, 'C:\\Music'));
    const b = plan.edits.find((e) => e.track.id === 'b')!;
    expect(b.text).toEqual({ title: 'Opus (Four Tet Remix)', remixer: 'Four Tet' });
    expect(b.keptMix).toBe(true);
  });

  it('믹스 떼기뿐인 곡은 쓸 게 없다', () => {
    const t = [track('m', 'C:\\Music\\House\\b.flac', { title: 'Opus (Extended Mix)', artist: 'Z' })];
    const o = opts(['mix']);
    const plan = planLibraryWrite(t, tidyLibrary(t, o), o, trackFiles(t, entries, 'C:\\Music'));
    expect(plan.edits).toEqual([]);
    expect(plan.onlyMix).toBe(1);
  });

  it('파일 값이 라이브러리와 다르면 알려 주고, 원하면 그 칸은 건너뛴다', () => {
    const o = opts(['number']);
    const plan = planLibraryWrite(tracks, tidyLibrary(tracks, o), o, trackFiles(tracks, entries, 'C:\\Music'));
    const a = plan.edits.filter((e) => e.track.id === 'a');
    const tags = () => ({ title: '01 - Glue (Original Mix)' });
    const keep = fileChanges(a, tags, true);
    expect(keep[0].differs).toEqual([{ field: 'title', file: '01 - Glue (Original Mix)', library: '01 - Glue' }]);
    expect(keep[0].skipped).toEqual(['title']);
    expect(keep[0].after.text).toEqual({});
    const force = fileChanges(a, tags, false);
    expect(force[0].after.text).toEqual({ title: 'Glue' });
    expect(force[0].before).toEqual({ title: '01 - Glue (Original Mix)' });
    // 파일이 이미 바꿀 값이면 다르다고 하지 않는다
    expect(fileChanges(a, () => ({ title: 'Glue' }), true)[0].differs).toEqual([]);
    // 태그를 아직 못 읽은 파일은 뺀다
    expect(fileChanges(a, () => undefined, true)).toEqual([]);
  });
});
