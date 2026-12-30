/**
 * 사용자가 고른 음원 폴더를 브라우저에서 직접 읽고 쓰는 부분(File System Access API, Chrome·Edge).
 * 파일은 이 컴퓨터 밖으로 나가지 않는다. 쓰기는 미리보기에서 확인한 뒤에만 한다.
 */

export const AUDIO_EXT = /\.(wav|wave|aif|aiff|aifc|flac|mp3|m4a|aac|ogg|opus|webm)$/i;
/** 중복 정리에서 지운 파일을 옮겨 둘 폴더. 훑을 때는 건너뛴다. */
export const TRASH_DIR = '_crate-reader-휴지통';
/** 원본에 쓰기 전 복사해 두는 폴더. 훑을 때는 건너뛴다. */
export const BACKUP_DIR = '_crate-reader-백업';

/* 브라우저 타입 정의에 아직 없는 부분까지 포함한 최소 형태. 테스트에서는 메모리 가짜로 바꿔 끼운다. */
export type PermissionMode = 'read' | 'readwrite';
export interface FileHandleLike {
  kind: 'file';
  name: string;
  getFile(): Promise<File>;
  createWritable?(): Promise<{ write(d: BlobPart): Promise<void>; close(): Promise<void>; abort?(): Promise<void> }>;
  /** 이름 바꾸기·다른 폴더로 옮기기(Chrome). 내 컴퓨터 폴더에서는 지원하지 않는 버전도 있다 */
  move?(a: string | DirHandleLike, b?: string): Promise<void>;
}
export interface DirHandleLike {
  kind: 'directory';
  name: string;
  values(): AsyncIterable<FileHandleLike | DirHandleLike>;
  getFileHandle(name: string, o?: { create?: boolean }): Promise<FileHandleLike>;
  getDirectoryHandle(name: string, o?: { create?: boolean }): Promise<DirHandleLike>;
  removeEntry?(name: string, o?: { recursive?: boolean }): Promise<void>;
  queryPermission?(o: { mode: PermissionMode }): Promise<PermissionState>;
  requestPermission?(o: { mode: PermissionMode }): Promise<PermissionState>;
}

export interface FolderEntry {
  /** 고른 폴더 기준 경로. 구분자는 항상 "/" */
  path: string;
  name: string;
  size: number;
  lastModified: number;
  handle: FileHandleLike;
  /** 이 파일이 들어 있는 폴더(이름 바꾸기·휴지통 이동에 쓴다) */
  parent: DirHandleLike;
}

type PickerWindow = { showDirectoryPicker?(o: { id?: string; mode?: PermissionMode; startIn?: string }): Promise<DirHandleLike> };

/** 폴더에 직접 쓸 수 있는 브라우저인가(Chrome·Edge PC). Safari·Firefox는 사본 다운로드로 대신한다. */
export function canWriteFolders(w: unknown = globalThis): boolean {
  return typeof (w as PickerWindow).showDirectoryPicker === 'function';
}

/** 폴더 선택 창을 띄운다. 사용자가 취소하면 undefined. 버튼 클릭 안에서 불러야 한다. */
export async function pickFolder(mode: PermissionMode = 'readwrite'): Promise<DirHandleLike | undefined> {
  const w = globalThis as unknown as PickerWindow;
  if (!w.showDirectoryPicker) throw new Error('이 브라우저는 폴더에 직접 쓰기를 지원하지 않아요. Chrome이나 Edge를 써 주세요.');
  try {
    return await w.showDirectoryPicker({ id: 'crate-reader-music', mode, startIn: 'music' });
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') return undefined;
    throw e;
  }
}

/**
 * 권한 상태를 확인하고, 없으면 요청한다. 요청(브라우저 팝업)은 버튼 클릭 안에서만 된다.
 * `ask: false`면 묻지 않고 현재 상태만 돌려준다(페이지를 열 때 기억한 폴더 확인용).
 */
export async function ensurePermission(dir: DirHandleLike, mode: PermissionMode, ask = true): Promise<boolean> {
  if (!dir.queryPermission) return true; // 테스트용 가짜나 권한 개념이 없는 환경
  if ((await dir.queryPermission({ mode })) === 'granted') return true;
  if (!ask || !dir.requestPermission) return false;
  return (await dir.requestPermission({ mode })) === 'granted';
}

export interface ScanProgress { files: number; folders: number }

/** 하위 폴더까지 훑어서 음원 파일만 모은다. 숨김 폴더와 휴지통 폴더는 건너뛴다. */
export async function scanFolder(root: DirHandleLike, onProgress?: (p: ScanProgress) => void, signal?: AbortSignal): Promise<FolderEntry[]> {
  const out: FolderEntry[] = [];
  const p: ScanProgress = { files: 0, folders: 0 };
  let last = 0;
  const walk = async (dir: DirHandleLike, prefix: string) => {
    p.folders++;
    for await (const h of dir.values()) {
      if (signal?.aborted) throw new DOMException('취소됨', 'AbortError');
      if (h.kind === 'directory') {
        if (h.name.startsWith('.') || h.name === TRASH_DIR || h.name === BACKUP_DIR) continue;
        await walk(h, `${prefix}${h.name}/`);
      } else if (AUDIO_EXT.test(h.name) && !h.name.startsWith('._')) {
        const f = await h.getFile();
        out.push({ path: prefix + h.name, name: h.name, size: f.size, lastModified: f.lastModified, handle: h, parent: dir });
        p.files++;
      }
      const now = Date.now();
      if (onProgress && now - last > 150) { last = now; onProgress({ ...p }); }
    }
  };
  await walk(root, '');
  onProgress?.({ ...p });
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

/* 고른 폴더 기억하기. 폴더 핸들은 IndexedDB에 그대로 저장할 수 있다(경로 문자열이 아니라 브라우저가 준 열쇠). */
const DB = 'crate-reader-folders';
const STORE = 'handles';
const KEY = 'music-root';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('IndexedDB 없음'));
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest | void): Promise<T | undefined> {
  const db = await openDb();
  try {
    return await new Promise<T | undefined>((resolve, reject) => {
      const t = db.transaction(STORE, mode);
      const req = fn(t.objectStore(STORE));
      t.oncomplete = () => resolve(req ? (req.result as T) : undefined);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    });
  } finally {
    db.close();
  }
}

export async function rememberFolder(dir: DirHandleLike, key = KEY): Promise<void> {
  try { await tx('readwrite', (s) => { s.put(dir, key); }); } catch { /* 저장이 막힌 환경이면 기억만 못 한다 */ }
}

export async function recallFolder(key = KEY): Promise<DirHandleLike | undefined> {
  try { return await tx<DirHandleLike>('readonly', (s) => s.get(key)); } catch { return undefined; }
}

export async function forgetFolder(key = KEY): Promise<void> {
  try { await tx('readwrite', (s) => { s.delete(key); }); } catch { /* 없음 */ }
}
