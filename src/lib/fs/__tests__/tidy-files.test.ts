import { describe, expect, it } from 'vitest';
import { RULE_ORDER } from '../../tidy';
import { tidyFiles, toTagEdits } from '../tidy-files';

const all = { rules: new Set(RULE_ORDER), genreMap: new Map([['techno', 'Techno']]) };

describe('tidyFiles', () => {
  const files = [
    { path: 'A/01 - glue.mp3', name: '01 - glue.mp3', tags: { title: '01 - Bicep - Glue (Four Tet Remix)', artist: 'Bicep', genre: 'techno', comment: 'Free Download www.x.com' } },
    { path: 'clean.flac', name: 'clean.flac', tags: { title: 'Fine', artist: 'Someone' } },
  ];
  const changes = tidyFiles(files, all);

  it('제목 번호·아티스트 중복을 고치고 믹스는 제목에 남긴다, 리믹서는 채운다', () => {
    const by = Object.fromEntries(changes.map((c) => [c.field, c.to]));
    expect(by.title).toBe('Glue (Four Tet Remix)');
    expect(by.remixer).toBe('Four Tet');
    expect(by.genre).toBe('Techno');
    expect(by.comment).toBe('');
    expect(changes.some((c) => c.field === 'mix')).toBe(false);
    expect(changes.every((c) => c.trackId === 'A/01 - glue.mp3')).toBe(true);
  });

  it('파일별 태그 변경으로 묶는다', () => {
    const edits = toTagEdits(changes, (p) => files.find((f) => f.path === p)?.tags);
    expect(edits).toHaveLength(1);
    expect(edits[0].after.text).toMatchObject({ title: 'Glue (Four Tet Remix)', remixer: 'Four Tet', genre: 'Techno', comment: '' });
    expect(edits[0].before).toMatchObject({ title: '01 - Bicep - Glue (Four Tet Remix)', remixer: undefined, genre: 'techno' });
  });
});
