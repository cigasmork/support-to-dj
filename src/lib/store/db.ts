/**
 * 이 브라우저에만 남는 저장소(IndexedDB). 읽은 라이브러리와 Gig check의 "고쳤음" 표시를 둔다.
 * 비공개 창이나 저장이 막힌 환경에서는 조용히 실패하고, 앱은 저장 없이 그대로 동작한다.
 */
import type { ParsedLibrary } from '../library/types';

const DB_NAME = 'crate-reader';
const STORE = 'kv';

let dbPromise: Promise<IDBDatabase> | undefined;

function open(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      if (typeof indexedDB === 'undefined') return reject(new Error('IndexedDB 없음'));
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(new Error('IndexedDB가 다른 탭에 막혀 있음'));
    }).catch((e) => {
      dbPromise = undefined;
      throw e;
    });
  }
  return dbPromise;
}

async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const db = await open();
  return new Promise<T | undefined>((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const req = fn(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(req ? req.result : undefined);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

async function get<T>(key: string): Promise<T | undefined> {
  try {
    return (await run<T>('readonly', (s) => s.get(key) as IDBRequest<T>)) ?? undefined;
  } catch {
    return undefined;
  }
}

async function put(key: string, value: unknown): Promise<boolean> {
  try {
    await run('readwrite', (s) => {
      s.put(value, key);
    });
    return true;
  } catch {
    return false;
  }
}

async function del(keys: string[]): Promise<void> {
  try {
    await run('readwrite', (s) => {
      for (const k of keys) s.delete(k);
    });
  } catch {
    /* 저장소가 없으면 지울 것도 없다 */
  }
}

export interface SavedLibrary {
  library: ParsedLibrary;
  names: string[];
  ms: number;
  /** ISO 시각 */
  savedAt: string;
}

/** 저장한 라이브러리. 없거나 읽을 수 없으면 undefined. */
export async function loadLibrary(): Promise<SavedLibrary | undefined> {
  const v = await get<SavedLibrary>('library');
  return v && Array.isArray(v.library?.tracks) ? v : undefined;
}

/** 새 라이브러리를 저장한다. 이전 라이브러리의 "고쳤음" 표시는 지운다. */
export async function saveLibrary(v: Omit<SavedLibrary, 'savedAt'>, opts: { keepFixed?: boolean } = {}): Promise<boolean> {
  // 다른 라이브러리를 넣으면 "고쳤음" 표시를 지운다. 같은 라이브러리를 보강(Serato 큐 채우기 등)할 때는 남긴다
  if (!opts.keepFixed) await del(['gig-fixed']);
  return put('library', { ...v, savedAt: new Date().toISOString() });
}

/** 라이브러리와 관련 기록을 모두 지운다. */
export async function clearLibrary(): Promise<void> {
  await del(['library', 'gig-fixed']);
}

/** 지운 라이브러리를 저장 시각과 "고쳤음" 표시까지 그대로 되돌린다. */
export async function restoreLibrary(v: SavedLibrary, fixed: string[]): Promise<boolean> {
  return (await put('library', v)) && (await put('gig-fixed', fixed));
}

/** Gig check "고쳤음" 표시(이슈 키 목록) */
export async function loadFixed(): Promise<string[]> {
  const v = await get<string[]>('gig-fixed');
  return Array.isArray(v) ? v : [];
}

export async function saveFixed(keys: string[]): Promise<boolean> {
  return put('gig-fixed', keys);
}

/** 스마트 크레이트 정의(규칙만). 라이브러리를 바꿔도 남는다. */
export async function loadCrates<T>(): Promise<T[]> {
  const v = await get<T[]>('crates');
  return Array.isArray(v) ? v : [];
}

export async function saveCrates<T>(defs: T[]): Promise<boolean> {
  return put('crates', defs);
}

/** 오디오 분석 결과(파일 지문 → 결과). 라이브러리를 바꿔도 남는다. */
export async function loadAnalysis<T>(key: string): Promise<T | undefined> {
  return get<T>(`analysis:${key}`);
}

export async function saveAnalysis(key: string, result: unknown): Promise<boolean> {
  return put(`analysis:${key}`, result);
}

/** 곡 파형 여러 개를 한 번에. 없는 자리는 undefined. 라이브러리를 바꿔도 남는다. */
export async function loadWaves<T>(keys: string[]): Promise<(T | undefined)[]> {
  try {
    const db = await open();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const reqs = keys.map((k) => tx.objectStore(STORE).get(`wave:${k}`) as IDBRequest<T | undefined>);
      tx.oncomplete = () => resolve(reqs.map((r) => r.result));
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } catch {
    return keys.map(() => undefined);
  }
}

export async function saveWave(key: string, v: unknown): Promise<boolean> {
  return put(`wave:${key}`, v);
}

/** 사용자 라이브러리에 맞춰 다시 맞춘 에너지 가중치(없으면 기본값) */
export async function loadEnergyWeights<T>(): Promise<T | undefined> {
  return get<T>('energy-weights');
}

export async function saveEnergyWeights(w: unknown | undefined): Promise<boolean> {
  if (w === undefined) {
    await del(['energy-weights']);
    return true;
  }
  return put('energy-weights', w);
}
