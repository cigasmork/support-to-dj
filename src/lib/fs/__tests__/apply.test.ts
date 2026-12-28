import { describe, expect, it } from 'vitest';
import { keyTagValue, toCamelot } from '../../library/keys';
import { applyTagChanges, BACKUP_DIR, undoJournal } from '../apply';
import { scanFolder, type DirHandleLike, type FileHandleLike } from '../folder';
import { readAnalysisTags } from '../read-tags';

/** 쓰기까지 되는 메모리 폴더. 파일을 쓸 때마다 수정 시각이 1씩 오른다. */
let clock = 1000;
type Node = { kind: 'file'; data: Uint8Array; mtime: number } | { kind: 'dir'; kids: Map<string, Node> };
function dirHandle(name: string, node: Extract<Node, { kind: 'dir' }>): DirHandleLike {
  const fileHandle = (n: string, f: Extract<Node, { kind: 'file' }>, opts: { failWrite?: boolean } = {}): FileHandleLike => ({
    kind: 'file', name: n,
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
    const b = res.journal!.items.find((i) => i.path === 'House/b.mp3')!.backup;
    expect(await bytesOf(dir, b)).toEqual(mp3());
    await expect(bytesOf(dir, res.journal!.items.find((i) => i.path === 'a.mp3')!.backup)).rejects.toThrow();
  });
});
