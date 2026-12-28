import { describe, expect, it } from 'vitest';
import { keyTagValue, toCamelot } from '../../library/keys';
import { applyRenames, applyTagChanges, applyTrash, BACKUP_DIR, undoJournal, type JournalItem } from '../apply';
import { scanFolder, TRASH_DIR, type DirHandleLike, type FileHandleLike } from '../folder';
import { readAnalysisTags } from '../read-tags';

/** 쓰기까지 되는 메모리 폴더. 파일을 쓸 때마다 수정 시각이 1씩 오른다. */
let clock = 1000;
type Node = { kind: 'file'; data: Uint8Array; mtime: number } | { kind: 'dir'; kids: Map<string, Node> };
/** move: Chrome처럼 FileSystemFileHandle.move()를 흉내 낸다(수정 시각 유지). 기본은 없음 → 복사로 대신 */
let withMove = false;
function dirHandle(name: string, node: Extract<Node, { kind: 'dir' }>): DirHandleLike {
  const fileHandle = (n: string, f: Extract<Node, { kind: 'file' }>, opts: { failWrite?: boolean } = {}): FileHandleLike => ({
    kind: 'file', name: n,
    ...(withMove ? { move: async (to: string | DirHandleLike) => { if (typeof to !== 'string') throw new TypeError('다른 폴더로는 못 옮김(복사로 대신)'); if (node.kids.has(to)) throw new DOMException('있음', 'InvalidModificationError'); node.kids.delete(n); node.kids.set(to, f); } } : {}),
    getFile: async () => new File([f.data as BlobPart], n, { lastModified: f.mtime }),
    createWritable: async () => {
      let buf: Uint8Array | undefined;
      return {
        write: async (d: BlobPart) => { if (opts.failWrite) throw new Error('디스크 가득 참'); buf = new Uint8Array(await new Blob([d]).arrayBuffer()); },
        close: async () => { if (buf) { f.data = buf; f.mtime = ++clock; } },
        abort: async () => { buf = undefined; },
      };
    },
  });
  return {
    kind: 'directory', name,
    async *values() { for (const [n, k] of node.kids) yield k.kind === 'dir' ? dirHandle(n, k) : fileHandle(n, k, { failWrite: n.includes('FAIL') }); },
    async getFileHandle(n, o) {
      let k = node.kids.get(n);
      if (!k && o?.create) node.kids.set(n, (k = { kind: 'file', data: new Uint8Array(), mtime: ++clock }));
      if (!k || k.kind !== 'file') throw new DOMException('없음', 'NotFoundError');
      return fileHandle(n, k, { failWrite: n.includes('FAIL') });
    },
    async getDirectoryHandle(n, o) {
      let k = node.kids.get(n);
      if (!k && o?.create) node.kids.set(n, (k = { kind: 'dir', kids: new Map() }));
      if (!k || k.kind !== 'dir') throw new DOMException('없음', 'NotFoundError');
      return dirHandle(n, k);
    },
    async removeEntry(n) { node.kids.delete(n); },
  };
}

const backupOf = (i: JournalItem) => ('backup' in i ? i.backup : '');
const mp3 = () => new Uint8Array([0xff, 0xfb, 0x90, 0, ...new Uint8Array(200).map((_, i) => i)]);
function music() {
  const sub: Node = { kind: 'dir', kids: new Map([['b.mp3', { kind: 'file', data: mp3(), mtime: 1 }], ['FAIL.mp3', { kind: 'file', data: mp3(), mtime: 1 }]]) };
  const root: Extract<Node, { kind: 'dir' }> = { kind: 'dir', kids: new Map<string, Node>([['a.mp3', { kind: 'file', data: mp3(), mtime: 1 }], ['House', sub]]) };
  return { root, dir: dirHandle('Music', root) };
}
const bytesOf = async (d: DirHandleLike, path: string) => {
  const parts = path.split('/');
  let h = d;
  for (const p of parts.slice(0, -1)) h = await h.getDirectoryHandle(p);
  return new Uint8Array(await (await (await h.getFileHandle(parts.at(-1)!)).getFile()).arrayBuffer());
};

describe('키 표기', () => {
  it('"8A (Am)" 형식으로 쓰고 다시 읽을 수 있다', () => {
    expect(keyTagValue('8A')).toBe('8A (Am)');
    expect(keyTagValue('3B')).toBe('3B (Db)');
    expect(keyTagValue('A minor')).toBeUndefined();
    for (const v of ['8A (Am)', '8A(Am)', '8A - Am', '08A/Am']) expect(toCamelot(v), v).toBe('8A');
  });
});

describe('applyTagChanges', () => {
  it('백업 → 쓰기 → 확인, 실패한 곡은 건너뛰고 원본은 그대로', async () => {
    const { dir } = music();
    const entries = await scanFolder(dir);
    const tags = { key: '8A (Am)', energy: 7 };
    const res = await applyTagChanges(dir, entries.map((entry) => ({ entry, after: tags })), { backup: true, now: new Date(2026, 11, 28, 9, 0, 0) });

    expect(res.done.map((d) => d.path)).toEqual(['a.mp3', 'House/b.mp3']);
    expect(res.failed).toEqual([{ path: 'House/FAIL.mp3', reason: '디스크 가득 참' }]);
    expect(readAnalysisTags(await bytesOf(dir, 'a.mp3'), 'a.mp3')).toEqual(tags);
    expect(await bytesOf(dir, 'House/FAIL.mp3')).toEqual(mp3());
    // 백업은 원본 그대로, 경로 구조 유지, 기록 파일도 남는다
    const run = `${BACKUP_DIR}/2026-12-28_09-00-00`;
    expect(await bytesOf(dir, `${run}/House/b.mp3`)).toEqual(mp3());
    expect(new TextDecoder().decode(await bytesOf(dir, `${run}/기록.json`))).toContain('House/b.mp3');
    expect(res.journal?.items.map((i) => i.path)).toEqual(['a.mp3', 'House/b.mp3']);
    // 다시 훑으면 백업 폴더는 목록에 나오지 않는다
    expect((await scanFolder(dir)).map((e) => e.path)).toEqual(['a.mp3', 'House/b.mp3', 'House/FAIL.mp3']);
  });

  it('훑은 뒤 바뀐 파일은 쓰지 않는다', async () => {
    const { root, dir } = music();
    const entries = await scanFolder(dir);
    (root.kids.get('a.mp3') as { mtime: number }).mtime = 999;
    const res = await applyTagChanges(dir, [{ entry: entries[0], after: { key: '1A (Abm)' } }], { backup: true });
    expect(res.done).toEqual([]);
    expect(res.failed[0].reason).toMatch(/다시 훑어/);
    expect(res.journal).toBeUndefined();
  });

  it('백업을 끄면 기록이 없다', async () => {
    const { dir } = music();
    const entries = await scanFolder(dir);
    const res = await applyTagChanges(dir, [{ entry: entries[0], after: { energy: 3 } }], { backup: false });
    expect(res.done.length).toBe(1);
    expect(res.journal).toBeUndefined();
    await expect(dir.getDirectoryHandle(BACKUP_DIR)).rejects.toThrow();
  });
});

describe('undoJournal', () => {
  it('원래 바이트로 되돌리고, 그 사이 바뀐 파일은 건너뛴다', async () => {
    const { root, dir } = music();
    const entries = (await scanFolder(dir)).filter((e) => !e.name.includes('FAIL'));
    const res = await applyTagChanges(dir, entries.map((entry) => ({ entry, after: { key: '8A (Am)' } })), { backup: true });
    // 적용 뒤 다른 프로그램이 b.mp3를 고쳤다고 치자
    const sub = root.kids.get('House') as Extract<Node, { kind: 'dir' }>;
    (sub.kids.get('b.mp3') as { mtime: number }).mtime = ++clock;

    const undo = await undoJournal(res.journal!);
    expect(undo.restored).toEqual(['a.mp3']);
    expect(undo.skipped.map((s) => s.path)).toEqual(['House/b.mp3']);
    expect(await bytesOf(dir, 'a.mp3')).toEqual(mp3());
    expect(readAnalysisTags(await bytesOf(dir, 'House/b.mp3'), 'b.mp3').key).toBe('8A (Am)');
    // 되돌린 곡의 백업만 지우고, 건너뛴 곡의 백업은 남긴다
    const b = backupOf(res.journal!.items.find((i) => i.path === 'House/b.mp3')!);
    expect(await bytesOf(dir, b)).toEqual(mp3());
    await expect(bytesOf(dir, backupOf(res.journal!.items.find((i) => i.path === 'a.mp3')!))).rejects.toThrow();
  });
});

describe('applyRenames', () => {
  const names = (root: Extract<Node, { kind: 'dir' }>) => [...root.kids.keys()].sort();

  it('복사로 이름을 바꾸고(move 없음) 되돌린다', async () => {
    withMove = false;
    const { root, dir } = music();
    const [a] = await scanFolder(dir);
    const res = await applyRenames(dir, [{ entry: a, to: 'Artist - Song.mp3' }]);
    expect(res.done).toEqual([{ from: 'a.mp3', to: 'Artist - Song.mp3' }]);
    expect(names(root)).toEqual(['Artist - Song.mp3', 'House']);
    expect(await bytesOf(dir, 'Artist - Song.mp3')).toEqual(mp3());
    expect(res.journal?.items[0]).toMatchObject({ kind: 'rename', path: 'Artist - Song.mp3', from: 'a.mp3' });

    const undo = await undoJournal(res.journal!);
    expect(undo.restored).toEqual(['a.mp3']);
    expect(names(root)).toEqual(['House', 'a.mp3']);
    expect(await bytesOf(dir, 'a.mp3')).toEqual(mp3());
  });

  it('move()가 있으면 쓰고, 하위 폴더 경로를 유지한다', async () => {
    withMove = true;
    try {
      const { root, dir } = music();
      const b = (await scanFolder(dir)).find((e) => e.name === 'b.mp3')!;
      const res = await applyRenames(dir, [{ entry: b, to: 'B side.mp3' }]);
      expect(res.done).toEqual([{ from: 'House/b.mp3', to: 'House/B side.mp3' }]);
      const sub = root.kids.get('House') as Extract<Node, { kind: 'dir' }>;
      expect((sub.kids.get('B side.mp3') as { mtime: number }).mtime).toBe(1); // move는 수정 시각을 그대로 둔다
    } finally { withMove = false; }
  });

  it('이미 있는 이름이면 하지 않고, 대소문자만 바꾸는 건 임시 이름을 거쳐 한다', async () => {
    const { root, dir } = music();
    const entries = await scanFolder(dir);
    const b = entries.find((e) => e.name === 'b.mp3')!;
    const blocked = await applyRenames(dir, [{ entry: b, to: 'FAIL.mp3' }]);
    expect(blocked.failed[0].reason).toMatch(/이미 있습니다/);
    expect(blocked.journal).toBeUndefined();

    const res = await applyRenames(dir, [{ entry: entries[0], to: 'A.mp3' }]);
    expect(res.done[0].to).toBe('A.mp3');
    expect(names(root)).toEqual(['A.mp3', 'House']);
  });

  it('훑은 뒤 바뀐 파일은 이름을 바꾸지 않는다', async () => {
    const { root, dir } = music();
    const [a] = await scanFolder(dir);
    (root.kids.get('a.mp3') as { mtime: number }).mtime = 5;
    const res = await applyRenames(dir, [{ entry: a, to: 'x.mp3' }]);
    expect(res.failed[0].reason).toMatch(/다시 훑어/);
    expect(names(root)).toEqual(['House', 'a.mp3']);
  });
});

describe('applyTrash', () => {
  it('휴지통 폴더로 옮기고(폴더 구조 유지, 같은 이름이면 번호) 되돌린다', async () => {
    withMove = true; // 다른 폴더로의 move는 가짜에서 실패 → 복사로 대신하는 길도 함께 시험
    try {
      const { root, dir } = music();
      const entries = await scanFolder(dir);
      const b = entries.find((e) => e.name === 'b.mp3')!;
      const res = await applyTrash(dir, [b]);
      expect(res.done).toEqual([{ from: 'House/b.mp3', to: `${TRASH_DIR}/House/b.mp3` }]);
      expect(await bytesOf(dir, `${TRASH_DIR}/House/b.mp3`)).toEqual(mp3());
      expect([...(root.kids.get('House') as Extract<Node, { kind: 'dir' }>).kids.keys()]).toEqual(['FAIL.mp3']);
      expect((await scanFolder(dir)).map((e) => e.path)).toEqual(['a.mp3', 'House/FAIL.mp3']); // 휴지통은 목록에서 빠진다

      // 같은 경로를 또 휴지통에 넣으면 번호를 붙인다
      const sub = root.kids.get('House') as Extract<Node, { kind: 'dir' }>;
      sub.kids.set('b.mp3', { kind: 'file', data: mp3(), mtime: 1 });
      const again = await applyTrash(dir, [(await scanFolder(dir)).find((e) => e.path === 'House/b.mp3')!]);
      expect(again.done[0].to).toBe(`${TRASH_DIR}/House/b (2).mp3`);

      // 첫 번째를 되돌리면 원래 자리로, 두 번째는 그 자리가 차 있어서 되돌리지 않는다
      expect((await undoJournal(res.journal!)).restored).toEqual(['House/b.mp3']);
      const second = await undoJournal(again.journal!);
      expect(second.restored).toEqual([]);
      expect(second.skipped[0].reason).toMatch(/같은 이름의 파일이 생겨서/);
      expect(await bytesOf(dir, `${TRASH_DIR}/House/b (2).mp3`)).toEqual(mp3()); // 휴지통에 그대로 남는다
    } finally { withMove = false; }
  });

  it('되돌리면 원래 자리로 돌아온다', async () => {
    const { dir } = music();
    const [a] = await scanFolder(dir);
    const res = await applyTrash(dir, [a]);
    expect((await scanFolder(dir)).map((e) => e.path)).not.toContain('a.mp3');
    const undo = await undoJournal(res.journal!);
    expect(undo.restored).toEqual(['a.mp3']);
    expect(await bytesOf(dir, 'a.mp3')).toEqual(mp3());
  });
});

describe('휴지통·백업 비우기', async () => {
  const { measure, emptyFolder, journalsAfterEmpty } = await import('../cleanup');
  it('크기를 재고, 비우고, 관련 기록을 고른다', async () => {
    const { root, dir } = music();
    const entries = await scanFolder(dir);
    const trash = await applyTrash(dir, [entries.find((e) => e.path === 'a.mp3')!]);
    const tags = await applyTagChanges(dir, [{ entry: entries.find((e) => e.path === 'House/b.mp3')!, after: { key: '8A (Am)' } }], { backup: true });
    expect(await measure(dir, 'trash')).toEqual({ files: 1, bytes: mp3().length, sample: ['a.mp3'] });
    expect((await measure(dir, 'backup'))!.files).toBe(2); // 원본 사본 + 기록.json

    const journals = [trash.journal!, tags.journal!];
    expect(journalsAfterEmpty(journals, 'trash').map((x) => [x.journal.id, x.remaining.length])).toEqual([[trash.journal!.id, 0]]);
    expect(journalsAfterEmpty(journals, 'backup').map((x) => x.journal.id)).toEqual([tags.journal!.id]);

    await emptyFolder(dir, 'trash');
    expect(await measure(dir, 'trash')).toBeUndefined();
    expect(root.kids.has(TRASH_DIR)).toBe(false);
    expect(root.kids.has(BACKUP_DIR)).toBe(true); // 다른 폴더는 그대로
    expect(root.kids.has('House')).toBe(true);
  });
  it('폴더가 없으면 크기 없음', async () => {
    expect(await measure(music().dir, 'backup')).toBeUndefined();
  });
});
