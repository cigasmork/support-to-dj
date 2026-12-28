/**
 * 미리보기에서 확인한 변경(태그 쓰기, 파일 이름 바꾸기)을 실제 파일에 적용하고, 되돌릴 수 있게 기록한다.
 *
 * 태그는 한 곡마다: 훑은 뒤 바뀌지 않았는지 확인 → 원본을 백업 폴더에 복사 → 새 내용 쓰기 → 다시 읽어 확인.
 * 브라우저는 임시 파일에 먼저 쓰고 close()할 때 바꿔치기하므로, 중간에 실패해도 원본이 반쯤 쓰이지 않는다.
 */
import { writeAnalysisTags, type AnalysisTags } from '../audio/tag-write';
import { BACKUP_DIR, TRASH_DIR, type DirHandleLike, type FileHandleLike, type FolderEntry } from './folder';
import { readAnalysisTags } from './read-tags';

export { BACKUP_DIR };

export type JournalItem =
  | {
      kind?: 'tags';
      path: string;
      /** 고른 폴더 기준 백업 파일 경로 */
      backup: string;
      /** 우리가 쓴 직후의 크기·수정 시각. 되돌릴 때 그 사이 다른 프로그램이 바꿨는지 본다 */
      size: number;
      lastModified: number;
    }
  /** rename: 같은 폴더 안 이름 바꾸기, trash: 휴지통 폴더로 옮기기. path는 옮긴 뒤, from은 옮기기 전 경로 */
  | { kind: 'rename'; path: string; from: string; size: number; lastModified: number }
  | { kind: 'trash'; path: string; from: string; size: number; lastModified: number };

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

async function writeFile(h: FileHandleLike, data: Uint8Array | Blob): Promise<void> {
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
    const note = { at: result.journal.at, folder: root.name, files: items.map((it) => ({ path: it.path, backup: 'backup' in it ? it.backup : undefined })) };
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
      if (it.kind === 'rename') {
        const back = splitPath(it.from).name;
        const dir = await dirAt(j.root, dirs, false);
        await renameIn(dir, target, name, back);
        out.restored.push(it.from);
        continue;
      }
      if (it.kind === 'trash') {
        const to = splitPath(it.from);
        const dest = await dirAt(j.root, to.dirs, true);
        if (await exists(dest, to.name)) throw new Error('원래 자리에 같은 이름의 파일이 생겨서 되돌리지 않았습니다.');
        await moveAcross(await dirAt(j.root, dirs, false), target, name, dest, to.name);
        out.restored.push(it.from);
        continue;
      }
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

/* ---------- 파일 이름 바꾸기 ---------- */

const exists = async (dir: DirHandleLike, name: string) => {
  try { await dir.getFileHandle(name); return true; } catch { return false; }
};

/** 같은 폴더 안에서 한 단계 이름 바꾸기. move()가 되면 그걸 쓰고, 안 되면 복사한 뒤 원래 파일을 지운다 */
async function moveOnce(dir: DirHandleLike, h: FileHandleLike, from: string, to: string): Promise<FileHandleLike> {
  if (h.move) {
    try {
      await h.move(to);
      return await dir.getFileHandle(to);
    } catch { /* 이 브라우저가 내 컴퓨터 폴더에서 move()를 못 하면 복사로 */ }
  }
  if (!dir.removeEntry) throw new Error('이 브라우저에서는 파일 이름을 바꿀 수 없습니다.');
  const src = await h.getFile();
  const target = await dir.getFileHandle(to, { create: true });
  try {
    await writeFile(target, src);
    if ((await target.getFile()).size !== src.size) throw new Error('복사한 파일 크기가 원본과 다릅니다.');
    await dir.removeEntry(from);
  } catch (e) {
    await dir.removeEntry(to).catch(() => undefined); // 반쯤 된 사본을 남기지 않는다
    throw new Error(`이름을 바꾸지 못했습니다(다른 프로그램에서 열려 있을 수 있어요): ${e instanceof Error ? e.message : e}`);
  }
  return target;
}

/**
 * 같은 폴더 안에서 `from` → `to`. 이미 같은 이름의 파일이 있으면 하지 않는다.
 * 대소문자만 바꾸는 경우(macOS·Windows는 같은 파일로 본다)는 임시 이름을 거친다.
 */
async function renameIn(dir: DirHandleLike, h: FileHandleLike, from: string, to: string): Promise<FileHandleLike> {
  const caseOnly = from !== to && from.toLowerCase() === to.toLowerCase();
  if (!caseOnly && (await exists(dir, to))) throw new Error(`같은 폴더에 "${to}" 파일이 이미 있습니다.`);
  if (!caseOnly) return moveOnce(dir, h, from, to);
  const tmp = `.crate-reader-tmp-${Date.now()}-${to}`;
  const mid = await moveOnce(dir, h, from, tmp);
  return moveOnce(dir, mid, tmp, to);
}

export interface RenameResult {
  done: { from: string; to: string }[];
  failed: { path: string; reason: string }[];
  journal?: Journal;
}

/** 이름 바꾸기. 되돌리기 기록은 항상 남긴다(이름만 바뀌어서 백업이 필요 없다) */
export async function applyRenames(
  root: DirHandleLike,
  changes: { entry: FolderEntry; to: string }[],
  opts: { now?: Date; onProgress?: (done: number, total: number) => void } = {},
): Promise<RenameResult> {
  const now = opts.now ?? new Date();
  const result: RenameResult = { done: [], failed: [] };
  const items: JournalItem[] = [];
  let n = 0;
  for (const { entry, to } of changes) {
    opts.onProgress?.(n++, changes.length);
    try {
      const file = await entry.handle.getFile();
      if (file.size !== entry.size || file.lastModified !== entry.lastModified) throw new Error('폴더를 훑은 뒤에 파일이 바뀌었습니다. 다시 훑어 주세요.');
      const moved = await renameIn(entry.parent, entry.handle, entry.name, to);
      const after = await moved.getFile();
      const path = entry.path.slice(0, entry.path.length - entry.name.length) + to;
      items.push({ kind: 'rename', path, from: entry.path, size: after.size, lastModified: after.lastModified });
      result.done.push({ from: entry.path, to: path });
    } catch (e) {
      result.failed.push({ path: entry.path, reason: e instanceof Error ? e.message : String(e) });
    }
  }
  opts.onProgress?.(changes.length, changes.length);
  if (items.length) result.journal = { id: `${runId(now)}-rename`, at: now.toISOString(), root, rootName: root.name, items };
  return result;
}

/* ---------- 휴지통 폴더로 옮기기(중복 정리) ---------- */

/** 다른 폴더로 옮기기. move(폴더, 이름)이 되면 그걸 쓰고, 안 되면 복사한 뒤 원래 파일을 지운다 */
async function moveAcross(fromDir: DirHandleLike, h: FileHandleLike, name: string, toDir: DirHandleLike, toName: string): Promise<FileHandleLike> {
  if (h.move) {
    try {
      await h.move(toDir, toName);
      return await toDir.getFileHandle(toName);
    } catch { /* 이 브라우저가 내 컴퓨터 폴더에서 move()를 못 하면 복사로 */ }
  }
  if (!fromDir.removeEntry || !toDir.removeEntry) throw new Error('이 브라우저에서는 파일을 옮길 수 없습니다.');
  const src = await h.getFile();
  const target = await toDir.getFileHandle(toName, { create: true });
  try {
    await writeFile(target, src);
    if ((await target.getFile()).size !== src.size) throw new Error('복사한 파일 크기가 원본과 다릅니다.');
    await fromDir.removeEntry(name);
  } catch (e) {
    await toDir.removeEntry(toName).catch(() => undefined);
    throw new Error(`옮기지 못했습니다(다른 프로그램에서 열려 있을 수 있어요): ${e instanceof Error ? e.message : e}`);
  }
  return target;
}

/** 휴지통 안에 같은 경로가 이미 있으면 "이름 (2).mp3"처럼 비어 있는 이름 */
async function freeName(dir: DirHandleLike, name: string): Promise<string> {
  if (!(await exists(dir, name))) return name;
  const dot = name.lastIndexOf('.');
  const base = dot > 0 ? name.slice(0, dot) : name, ext = dot > 0 ? name.slice(dot) : '';
  for (let i = 2; i < 1000; i++) { const n = `${base} (${i})${ext}`; if (!(await exists(dir, n))) return n; }
  throw new Error('휴지통에 같은 이름이 너무 많습니다.');
}

export interface TrashResult {
  done: { from: string; to: string }[];
  failed: { path: string; reason: string }[];
  journal?: Journal;
}

/** 파일을 지우지 않고 고른 폴더 안 휴지통 폴더로 옮긴다(원래 폴더 구조 유지). 되돌리기 기록을 남긴다 */
export async function applyTrash(
  root: DirHandleLike,
  entries: FolderEntry[],
  opts: { now?: Date; onProgress?: (done: number, total: number) => void } = {},
): Promise<TrashResult> {
  const now = opts.now ?? new Date();
  const result: TrashResult = { done: [], failed: [] };
  const items: JournalItem[] = [];
  let n = 0;
  for (const entry of entries) {
    opts.onProgress?.(n++, entries.length);
    try {
      const file = await entry.handle.getFile();
      if (file.size !== entry.size || file.lastModified !== entry.lastModified) throw new Error('폴더를 훑은 뒤에 파일이 바뀌었습니다. 다시 훑어 주세요.');
      const { dirs } = splitPath(entry.path);
      const dest = await dirAt(root, [TRASH_DIR, ...dirs], true);
      const toName = await freeName(dest, entry.name);
      const moved = await moveAcross(entry.parent, entry.handle, entry.name, dest, toName);
      const after = await moved.getFile();
      const to = [TRASH_DIR, ...dirs, toName].join('/');
      items.push({ kind: 'trash', path: to, from: entry.path, size: after.size, lastModified: after.lastModified });
      result.done.push({ from: entry.path, to });
    } catch (e) {
      result.failed.push({ path: entry.path, reason: e instanceof Error ? e.message : String(e) });
    }
  }
  opts.onProgress?.(entries.length, entries.length);
  if (items.length) result.journal = { id: `${runId(now)}-trash`, at: now.toISOString(), root, rootName: root.name, items };
  return result;
}
