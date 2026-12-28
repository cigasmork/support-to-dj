/**
 * 음원 폴더 안의 중복 찾기.
 * - 똑같은 파일: 크기가 같은 것만 골라 앞뒤 일부 → 전체 내용 지문(SHA-256)으로 확인한다. 확실하다.
 * - 같은 곡으로 보이는 파일: 태그(아티스트+제목)나 복사본 표시를 뗀 파일 이름이 같다. 형식·음질이 다를 수 있어 사람이 확인해야 한다.
 */
import type { FolderEntry } from './folder';
import type { NameInfo } from './rename';

export type DupeKind = 'exact' | 'similar';

export interface DupeGroup {
  kind: DupeKind;
  files: FolderEntry[];
  /** 남기기를 추천하는 파일 경로 */
  keep: string;
  /** 왜 그 파일을 남기는지 */
  why: string;
}

const LOSSLESS = /\.(flac|wav|wave|aif|aiff|aifc)$/i;

const fold = (s: string) =>
  s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/\b(feat|ft)\.?\s.*$/, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** 복사본 표시("(1)", " - Copy", " 복사본", " copy 2")를 뗀 이름 */
export function copyFreeName(name: string): string {
  let s = name.replace(/\.[^.]+$/, '');
  for (let i = 0; i < 3; i++) {
    s = s.replace(/\s*\(\d{1,2}\)$/, '')
      .replace(/\s*[-_]?\s*(copy|kopie|kopia|복사본|사본|コピー)(\s*\(?\d{1,2}\)?)?$/i, '')
      .trim();
  }
  return s;
}

const hasCopyMark = (name: string) => copyFreeName(name) !== name.replace(/\.[^.]+$/, '');

async function sha256(data: BufferSource): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  return Array.from(d, (b) => b.toString(16).padStart(2, '0')).join('');
}

const EDGE = 64 * 1024;

export interface DupeProgress { stage: 'compare' | 'tags'; done: number; total: number }

/** 내용이 똑같은 파일 묶음. 빈 파일은 뺀다 */
export async function findExactGroups(entries: FolderEntry[], onProgress?: (p: DupeProgress) => void, signal?: AbortSignal): Promise<FolderEntry[][]> {
  const bySize = new Map<number, FolderEntry[]>();
  for (const e of entries) if (e.size > 0) (bySize.get(e.size) ?? bySize.set(e.size, []).get(e.size)!).push(e);
  const candidates = [...bySize.values()].filter((g) => g.length > 1);
  const total = candidates.reduce((n, g) => n + g.length, 0);
  let done = 0;
  const out: FolderEntry[][] = [];
  for (const group of candidates) {
    // 1단계: 앞뒤 64KB만 비교(대부분 여기서 갈린다)
    const quick = new Map<string, FolderEntry[]>();
    for (const e of group) {
      if (signal?.aborted) throw new DOMException('취소됨', 'AbortError');
      const f = await e.handle.getFile();
      const head = await f.slice(0, EDGE).arrayBuffer();
      const tail = f.size > EDGE ? await f.slice(f.size - EDGE).arrayBuffer() : new ArrayBuffer(0);
      const k = (await sha256(head)) + (await sha256(tail));
      (quick.get(k) ?? quick.set(k, []).get(k)!).push(e);
      onProgress?.({ stage: 'compare', done: ++done, total });
    }
    // 2단계: 앞뒤가 같은 것만 전체 내용으로 확인
    for (const q of quick.values()) {
      if (q.length < 2) continue;
      const full = new Map<string, FolderEntry[]>();
      for (const e of q) {
        if (signal?.aborted) throw new DOMException('취소됨', 'AbortError');
        const k = await sha256(await (await e.handle.getFile()).arrayBuffer());
        (full.get(k) ?? full.set(k, []).get(k)!).push(e);
      }
      for (const g of full.values()) if (g.length > 1) out.push(g);
    }
  }
  return out;
}

/** 태그(아티스트+제목) 또는 복사본 표시를 뗀 이름이 같은 묶음. `exact`의 한 묶음 안 파일끼리만 모였으면 뺀다(이미 똑같은 파일로 찾음) */
export function findSimilarGroups(entries: FolderEntry[], infos: Map<string, NameInfo>, exact: FolderEntry[][]): FolderEntry[][] {
  const keyOf = (e: FolderEntry) => {
    const i = infos.get(e.path);
    if (i?.artist && i.title) {
      const k = `${fold(i.artist)}|${fold(i.title)}`;
      if (k !== '|') return `t:${k}`;
    }
    const n = fold(copyFreeName(e.name));
    return n.length >= 3 ? `n:${n}` : undefined;
  };
  const groups = new Map<string, FolderEntry[]>();
  for (const e of entries) { const k = keyOf(e); if (k) (groups.get(k) ?? groups.set(k, []).get(k)!).push(e); }
  // 똑같은 파일 묶음은 하나로 본다: 그 묶음 말고 다른 파일이 더 있을 때만 "같은 곡" 묶음이 된다
  const exactOf = new Map<string, number>();
  exact.forEach((g, i) => g.forEach((e) => exactOf.set(e.path, i)));
  const out: FolderEntry[][] = [];
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    const distinct = new Set(g.map((e) => exactOf.get(e.path) ?? e.path));
    if (distinct.size > 1) out.push(g);
  }
  return out;
}

/**
 * 남길 파일 추천. 라이브러리에 있는 곡 → (같은 곡이면) 무손실 → 큰 파일(음질) → 복사본 표시 없는 이름 → 얕은 경로 → 오래된 파일.
 */
export function chooseKeeper(files: FolderEntry[], kind: DupeKind, inLibrary: Set<string>): { keep: string; why: string } {
  const score = (e: FolderEntry): (number | string)[] => [
    inLibrary.has(e.path) ? 0 : 1,
    kind === 'similar' ? (LOSSLESS.test(e.name) ? 0 : 1) : 0,
    kind === 'similar' ? -e.size : 0,
    hasCopyMark(e.name) ? 1 : 0,
    e.path.split('/').length,
    e.lastModified,
    e.path,
  ];
  const sorted = [...files].sort((a, b) => {
    const x = score(a), y = score(b);
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
    return 0;
  });
  const k = sorted[0], second = sorted[1];
  let why = '먼저 생긴 파일';
  if (inLibrary.has(k.path) && !inLibrary.has(second.path)) why = 'DJ 라이브러리에 등록된 파일';
  else if (kind === 'similar' && LOSSLESS.test(k.name) && !LOSSLESS.test(second.name)) why = '무손실 형식';
  else if (kind === 'similar' && k.size > second.size) why = '더 큰 파일(음질이 높을 가능성)';
  else if (!hasCopyMark(k.name) && hasCopyMark(second.name)) why = '복사본 표시가 없는 이름';
  else if (k.path.split('/').length < second.path.split('/').length) why = '더 위쪽 폴더';
  return { keep: k.path, why };
}

export function buildGroups(exact: FolderEntry[][], similar: FolderEntry[][], inLibrary: Set<string>): DupeGroup[] {
  const mk = (kind: DupeKind) => (files: FolderEntry[]): DupeGroup => ({ kind, files: [...files].sort((a, b) => a.path.localeCompare(b.path)), ...chooseKeeper(files, kind, inLibrary) });
  return [...exact.map(mk('exact')), ...similar.map(mk('similar'))];
}
