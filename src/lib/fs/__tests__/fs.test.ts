import { describe, expect, it } from 'vitest';
import { writeAnalysisTags } from '../../audio/tag-write';
import { scanFolder, TRASH_DIR, type DirHandleLike, type FileHandleLike } from '../folder';
import { fileNameProblem, reviewPlan, summarizePlan, trashPathOf, type Change } from '../plan';
import { readAnalysisTags } from '../read-tags';

type Tree = { [name: string]: Tree | Uint8Array };
function fakeDir(name: string, tree: Tree): DirHandleLike {
  const kids = Object.entries(tree).map(([n, v]): FileHandleLike | DirHandleLike =>
    v instanceof Uint8Array ? { kind: 'file', name: n, getFile: async () => new File([v as BlobPart], n, { lastModified: 1 }) } : fakeDir(n, v),
  );
  return {
    kind: 'directory', name,
    async *values() { yield* kids; },
    getFileHandle: async (n) => kids.find((k): k is FileHandleLike => k.kind === 'file' && k.name === n)!,
    getDirectoryHandle: async (n) => kids.find((k): k is DirHandleLike => k.kind === 'directory' && k.name === n)!,
  };
}

const b = (n: number) => new Uint8Array(n);

describe('scanFolder', () => {
  it('하위 폴더까지 음원만 모으고 숨김·휴지통 폴더는 건너뛴다', async () => {
    const root = fakeDir('Music', {
      'b.mp3': b(3), 'cover.jpg': b(1), '._b.mp3': b(1),
      House: { 'a.flac': b(5), Deep: { 'c.wav': b(2) } },
      '.cache': { 'x.mp3': b(1) },
      [TRASH_DIR]: { 'old.mp3': b(1) },
    });
    const files = await scanFolder(root);
    expect(files.map((f) => f.path)).toEqual(['b.mp3', 'House/a.flac', 'House/Deep/c.wav']);
    expect(files[1].size).toBe(5);
    expect(files[2].parent.name).toBe('Deep');
  });
});

describe('fileNameProblem', () => {
  it('Windows·macOS에서 못 쓰는 이름을 막는다', () => {
    expect(fileNameProblem('Artist - Title.mp3')).toBeUndefined();
    expect(fileNameProblem('한글 제목 (Extended Mix).flac')).toBeUndefined();
    for (const bad of ['', 'a/b.mp3', 'a:b.mp3', 'what?.mp3', 'x.mp3 ', 'x.', '.hidden.mp3', 'CON.mp3', 'nul']) expect(fileNameProblem(bad), bad).toBeDefined();
    expect(fileNameProblem(`${'가'.repeat(90)}.mp3`)).toBeDefined(); // 270바이트
  });
});

describe('reviewPlan', () => {
  const existing = ['A/one.mp3', 'A/two.mp3', 'A/three.flac', 'B/clip.m4a'];
  const review = (cs: Change[]) => reviewPlan(cs, existing);

  it('태그: 바뀌는 것만 ready, 같으면 unchanged, 형식·값이 틀리면 blocked', () => {
    const r = review([
      { kind: 'tags', path: 'A/one.mp3', before: { key: '8A' }, after: { key: '9A', energy: 6 } },
      { kind: 'tags', path: 'A/two.mp3', before: { key: '8a', energy: 6 }, after: { key: '8A', energy: 6 } },
      { kind: 'tags', path: 'B/clip.m4a', before: {}, after: { key: '1A' } },
      { kind: 'tags', path: 'A/three.flac', before: {}, after: { energy: 11 } },
      { kind: 'tags', path: 'A/gone.mp3', before: {}, after: { key: '1A' } },
    ]);
    expect(r.map((x) => x.status)).toEqual(['ready', 'unchanged', 'blocked', 'blocked', 'blocked']);
    expect(r[4].problems[0]).toMatch(/다시 훑어/);
  });

  it('이름 바꾸기: 충돌·확장자 변경·같은 목표를 막고, 대소문자만 바꾸는 건 허용한다', () => {
    const r = review([
      { kind: 'rename', path: 'A/one.mp3', to: 'two.mp3' },
      { kind: 'rename', path: 'A/three.flac', to: 'three.mp3' },
      { kind: 'rename', path: 'B/clip.m4a', to: 'clip.m4a' },
    ]);
    expect(r.map((x) => x.status)).toEqual(['blocked', 'blocked', 'unchanged']);
    expect(r[0].problems.join()).toMatch(/이미 있습니다/);

    const caseOnly = review([{ kind: 'rename', path: 'A/two.mp3', to: 'Two.MP3' }]);
    expect(caseOnly[0].status).toBe('ready');
    expect(caseOnly[0].notes.join()).toMatch(/경로가 끊겨/);

    const twice = review([
      { kind: 'rename', path: 'A/one.mp3', to: 'new.mp3' },
      { kind: 'rename', path: 'A/two.mp3', to: 'NEW.mp3' },
    ]);
    expect(twice.every((x) => x.status === 'blocked' && /같은 이름/.test(x.problems.join()))).toBe(true);
  });

  it('휴지통: 같은 파일의 다른 변경은 막고, 중복 항목은 한 번만 센다', () => {
    const r = review([
      { kind: 'tags', path: 'A/one.mp3', before: {}, after: { key: '1A' } },
      { kind: 'trash', path: 'A/one.mp3', reason: '중복' },
      { kind: 'trash', path: 'a/ONE.mp3' },
      { kind: 'trash', path: 'A/two.mp3' },
    ]);
    expect(r.map((x) => x.status)).toEqual(['blocked', 'ready', 'unchanged', 'ready']);
    expect(trashPathOf('A/one.mp3')).toBe(`${TRASH_DIR}/A/one.mp3`);
    expect(summarizePlan(r)).toEqual({ ready: 2, unchanged: 1, blocked: 1, kinds: { tags: 0, rename: 0, trash: 2 } });
  });
});

describe('readAnalysisTags', () => {
  const mp3 = () => new Uint8Array([0xff, 0xfb, 0x90, 0, ...b(100)]);
  const wav = () => {
    const out = new Uint8Array(12 + 8 + 4);
    out.set([82, 73, 70, 70]); new DataView(out.buffer).setUint32(4, out.length - 8, true);
    out.set([87, 65, 86, 69, 100, 97, 116, 97], 8); new DataView(out.buffer).setUint32(16, 4, true);
    return out;
  };

  it('우리가 쓴 키·에너지를 다시 읽는다(MP3·WAV)', () => {
    for (const [name, bytes] of [['x.mp3', mp3()], ['x.wav', wav()]] as const) {
      const tagged = writeAnalysisTags(bytes, name, { key: '11B', energy: 7 });
      expect(readAnalysisTags(tagged, name), name).toEqual({ key: '11B', energy: 7 });
    }
  });

  it('태그가 없거나 모르는 형식이면 빈 값', () => {
    expect(readAnalysisTags(mp3(), 'x.mp3')).toEqual({});
    expect(readAnalysisTags(wav(), 'x.wav')).toEqual({});
    expect(readAnalysisTags(b(10), 'x.m4a')).toEqual({});
    expect(readAnalysisTags(b(10), 'x.flac')).toEqual({});
  });
});
