import { describe, expect, it } from 'vitest';
import { buildGroups, chooseKeeper, copyFreeName, findExactGroups, findSimilarGroups } from '../dupes';
import type { DirHandleLike, FolderEntry } from '../folder';
import type { NameInfo } from '../rename';

const parent = { kind: 'directory', name: 'x' } as unknown as DirHandleLike;
let t = 0;
function entry(path: string, data: Uint8Array, lastModified = ++t): FolderEntry {
  const name = path.split('/').pop()!;
  return { path, name, size: data.length, lastModified, parent, handle: { kind: 'file', name, getFile: async () => new File([data as BlobPart], name) } };
}
const bytes = (n: number, seed: number) => Uint8Array.from({ length: n }, (_, i) => (i * 31 + seed) & 255);

describe('copyFreeName', () => {
  it('복사본 표시를 뗀다', () => {
    for (const n of ['Song (1).mp3', 'Song - Copy.mp3', 'Song copy 2.mp3', 'Song 복사본.mp3', 'Song - 사본 (2).mp3', 'Song (1) (2).mp3']) expect(copyFreeName(n), n).toBe('Song');
    expect(copyFreeName('Track 01.mp3')).toBe('Track 01');
    expect(copyFreeName('Copycat.mp3')).toBe('Copycat');
  });
});

describe('findExactGroups', () => {
  it('크기만 같은 파일은 빼고, 내용이 같은 것만 묶는다(앞뒤만 같고 가운데가 다른 경우 포함)', async () => {
    const big = bytes(300_000, 1);
    const middle = big.slice(); middle[150_000] ^= 1; // 앞뒤 64KB는 같고 가운데만 다름
    const files = [
      entry('a.mp3', big), entry('dup/a (1).mp3', big.slice()), entry('mid.mp3', middle),
      entry('other.mp3', bytes(300_000, 2)), entry('small.mp3', bytes(10, 3)), entry('empty1.mp3', new Uint8Array()), entry('empty2.mp3', new Uint8Array()),
    ];
    const groups = await findExactGroups(files);
    expect(groups.map((g) => g.map((e) => e.path).sort())).toEqual([['a.mp3', 'dup/a (1).mp3']]);
  });
});

describe('findSimilarGroups', () => {
  it('태그나 복사본 표시를 뗀 이름이 같으면 묶고, 똑같은 파일 묶음만 있으면 뺀다', () => {
    const d = bytes(5, 1);
    const files = [entry('Bicep - Glue.mp3', d), entry('flac/Glue.flac', bytes(9, 2)), entry('Intro.mp3', bytes(4, 3)), entry('Intro (1).mp3', bytes(4, 3)), entry('Solo.wav', bytes(6, 4))];
    const infos = new Map<string, NameInfo>([
      ['Bicep - Glue.mp3', { name: 'Bicep - Glue', artist: 'Bicep', title: 'Glue' }],
      ['flac/Glue.flac', { name: 'Glue', artist: 'BICEP', title: 'Glue (feat. Someone)' }],
    ]);
    const exact = [[files[2], files[3]]];
    const groups = findSimilarGroups(files, infos, exact);
    expect(groups.map((g) => g.map((e) => e.path))).toEqual([['Bicep - Glue.mp3', 'flac/Glue.flac']]);
  });
});

describe('chooseKeeper', () => {
  const a = entry('Music/Song.mp3', bytes(100, 1), 5);
  const copy = entry('Music/Song (1).mp3', bytes(100, 1), 1);
  const flac = entry('Music/Song.flac', bytes(400, 2), 9);
  it('라이브러리 > 무손실(같은 곡) > 복사본 표시 없는 이름', () => {
    expect(chooseKeeper([a, copy], 'exact', new Set())).toEqual({ keep: 'Music/Song.mp3', why: '복사본 표시가 없는 이름' });
    expect(chooseKeeper([a, copy], 'exact', new Set(['Music/Song (1).mp3']))).toEqual({ keep: 'Music/Song (1).mp3', why: 'DJ 라이브러리에 등록된 파일' });
    expect(chooseKeeper([a, flac], 'similar', new Set())).toEqual({ keep: 'Music/Song.flac', why: '무손실 형식' });
  });
  it('묶음을 만든다', () => {
    const g = buildGroups([[copy, a]], [[a, flac]], new Set());
    expect(g.map((x) => [x.kind, x.keep, x.files.length])).toEqual([['exact', 'Music/Song.mp3', 2], ['similar', 'Music/Song.flac', 2]]);
  });
});
