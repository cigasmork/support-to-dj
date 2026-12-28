/**
 * 미리보기에서 확인한 태그 변경을 원본 파일에 쓰고, 되돌릴 수 있게 기록한다.
 *
 * 한 곡마다: 훑은 뒤 바뀌지 않았는지 확인 → 원본을 백업 폴더에 복사 → 새 내용 쓰기 → 다시 읽어 확인.
 * 브라우저는 임시 파일에 먼저 쓰고 close()할 때 바꿔치기하므로, 중간에 실패해도 원본이 반쯤 쓰이지 않는다.
 */
import { writeAnalysisTags, type AnalysisTags } from '../audio/tag-write';
import { BACKUP_DIR, type DirHandleLike, type FileHandleLike, type FolderEntry } from './folder';
import { readAnalysisTags } from './read-tags';

export { BACKUP_DIR };

export interface JournalItem {
  path: string;
  /** 고른 폴더 기준 백업 파일 경로 */
  backup: string;
  /** 우리가 쓴 직후의 크기·수정 시각. 되돌릴 때 그 사이 다른 프로그램이 바꿨는지 본다 */
  size: number;
  lastModified: number;
}

export interface Journal {
  id: string;
  /** ISO 시각 */
  at: string;
  root: DirHandleLike;
  rootName: string;
  items: JournalItem[];
}

export interface ApplyResult {
  done: { path: string; tags: AnalysisTags }[];
  failed: { path: string; reason: string }[];
  journal?: Journal;
}

const splitPath = (p: string) => { const parts = p.split('/'); return { dirs: parts.slice(0, -1), name: parts[parts.length - 1] }; };

async function dirAt(root: DirHandleLike, dirs: string[], create: boolean): Promise<DirHandleLike> {
  let d = root;
  for (const n of dirs) d = await d.getDirectoryHandle(n, { create });
  return d;
}

async function writeFile(h: FileHandleLike, data: Uint8Array): Promise<void> {
  if (!h.createWritable) throw new Error('이 브라우저에서는 파일에 쓸 수 없습니다.');
  const w = await h.createWritable();
  try {
    await w.write(data as BlobPart);
    await w.close();
  } catch (e) {
    await w.abort?.().catch(() => undefined);
    throw e;
  }
}

async function writeAt(root: DirHandleLike, path: string, data: Uint8Array): Promise<void> {
  const { dirs, name } = splitPath(path);
  await writeFile(await (await dirAt(root, dirs, true)).getFileHandle(name, { create: true }), data);
}

const sameTag = (a: AnalysisTags, b: AnalysisTags) =>
  (b.key === undefined || a.key === b.key) && (b.energy === undefined || a.energy === b.energy);

/** 백업 폴더 이름: 이 컴퓨터 시각 기준 "2026-12-28_18-05-09" */
const runId = (d: Date) => {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
};

/**
 * 태그를 원본에 쓴다. `backup: false`면 백업과 되돌리기 기록을 만들지 않는다.
 * 실패한 곡은 건너뛰고 나머지는 계속한다.
 */
export async function applyTagChanges(
  root: DirHandleLike,
  changes: { entry: FolderEntry; after: AnalysisTags }[],
  opts: { backup: boolean; now?: Date; onProgress?: (done: number, total: number) => void },
): Promise<ApplyResult> {
  const now = opts.now ?? new Date();
  const id = runId(now);
  const result: ApplyResult = { done: [], failed: [] };
  const items: JournalItem[] = [];
  let n = 0;
  for (const { entry, after } of changes) {
    opts.onProgress?.(n++, changes.length);
    try {
      const file = await entry.handle.getFile();
      if (file.size !== entry.size || file.lastModified !== entry.lastModified) throw new Error('폴더를 훑은 뒤에 파일이 바뀌었습니다. 다시 훑어 주세요.');
      const original = new Uint8Array(await file.arrayBuffer());
      const next = writeAnalysisTags(original, entry.name, after);
      const backup = `${BACKUP_DIR}/${id}/${entry.path}`;
      if (opts.backup) {
        await writeAt(root, backup, original);
        const copy = await (await dirAt(root, splitPath(backup).dirs, false)).getFileHandle(entry.name);
        if ((await copy.getFile()).size !== original.length) throw new Error('백업을 확인하지 못해 원본을 건드리지 않았습니다.');
      }
      await writeFile(entry.handle, next);
      const written = await entry.handle.getFile();
      const check = readAnalysisTags(new Uint8Array(await written.arrayBuffer()), entry.name);
      if (written.size !== next.length || !sameTag(check, after)) throw new Error('쓴 뒤 다시 읽은 값이 다릅니다. 백업에서 되돌려 주세요.');
      if (opts.backup) items.push({ path: entry.path, backup, size: written.size, lastModified: written.lastModified });
      result.done.push({ path: entry.path, tags: check });
    } catch (e) {
      result.failed.push({ path: entry.path, reason: e instanceof Error ? e.message : String(e) });
    }
  }
  opts.onProgress?.(changes.length, changes.length);
  if (items.length) {
    result.journal = { id, at: now.toISOString(), root, rootName: root.name, items };
    // 브라우저 저장소가 지워져도 사람이 보고 되돌릴 수 있게 백업 폴더에도 적어 둔다
    const note = { at: result.journal.at, folder: root.name, files: items.map(({ path, backup }) => ({ path, backup })) };
    await writeAt(root, `${BACKUP_DIR}/${id}/기록.json`, new TextEncoder().encode(JSON.stringify(note, null, 2))).catch(() => undefined);
  }
  return result;
}

export interface UndoResult {
  restored: string[];
  skipped: { path: string; reason: string }[];
}

/** 기록대로 백업을 원래 자리에 되돌린다. 우리가 쓴 뒤 다른 프로그램이 바꾼 파일은 건드리지 않는다. */
export async function undoJournal(j: Journal): Promise<UndoResult> {
  const out: UndoResult = { restored: [], skipped: [] };
  for (const it of [...j.items].reverse()) {
    try {
      const { dirs, name } = splitPath(it.path);
      const target = await (await dirAt(j.root, dirs, false)).getFileHandle(name);
      const now = await target.getFile();
      if (now.size !== it.size || now.lastModified !== it.lastModified) { out.skipped.push({ path: it.path, reason: '적용한 뒤에 다른 프로그램이 파일을 바꿨습니다. 백업 폴더에서 직접 확인해 주세요.' }); continue; }
      const b = splitPath(it.backup);
      const backupDir = await dirAt(j.root, b.dirs, false);
      const data = new Uint8Array(await (await (await backupDir.getFileHandle(b.name)).getFile()).arrayBuffer());
      await writeFile(target, data);
      if ((await target.getFile()).size !== data.length) throw new Error('되돌린 파일 크기가 백업과 다릅니다.');
      await backupDir.removeEntry?.(b.name); // 되돌린 곡의 백업은 더 필요 없다
      out.restored.push(it.path);
    } catch (e) {
      out.skipped.push({ path: it.path, reason: e instanceof Error ? e.message : String(e) });
    }
  }
  return out;
}

/* 되돌리기 기록은 브라우저(IndexedDB)에 최근 10개까지 둔다. 폴더 핸들도 함께 저장된다. */
const DB = 'crate-reader-journal';
const STORE = 'runs';
const KEEP = 10;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('IndexedDB 없음'));
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function withStore<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest | void): Promise<T | undefined> {
  const db = await openDb();
  try {
    return await new Promise<T | undefined>((resolve, reject) => {
      const t = db.transaction(STORE, mode);
      const req = fn(t.objectStore(STORE));
      t.oncomplete = () => resolve(req ? (req.result as T) : undefined);
      t.onerror = () => reject(t.error);
    });
  } finally { db.close(); }
}

export async function listJournals(): Promise<Journal[]> {
  try { return ((await withStore<Journal[]>('readonly', (s) => s.getAll())) ?? []).sort((a, b) => b.id.localeCompare(a.id)); } catch { return []; }
}

export async function saveJournal(j: Journal): Promise<boolean> {
  try {
    await withStore('readwrite', (s) => { s.put(j); });
    const all = await listJournals();
    for (const old of all.slice(KEEP)) await withStore('readwrite', (s) => { s.delete(old.id); });
    return true;
  } catch { return false; }
}

/** 남은 항목이 있으면 그것만 남기고, 없으면 기록을 지운다 */
export async function updateJournal(j: Journal, remaining: JournalItem[]): Promise<void> {
  try { await withStore('readwrite', (s) => { if (remaining.length) s.put({ ...j, items: remaining }); else s.delete(j.id); }); } catch { /* 저장소 없음 */ }
}
