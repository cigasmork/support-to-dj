/**
 * 불러온 DJ 라이브러리와 연 음원 폴더를 맞춰 본다.
 * - 끊긴 경로: 라이브러리 곡의 파일이 폴더에 없다 → 옮겨졌거나 이름이 바뀐 파일을 후보로 찾는다.
 * - 고아 파일: 폴더에는 있는데 라이브러리 어느 곡도 가리키지 않는다.
 * 브라우저는 고른 폴더의 실제 위치를 알려 주지 않으므로, 라이브러리 경로와 폴더 안 경로가 겹치는 부분으로 추정한다.
 */
import type { Track } from '../library/types';
import type { FolderEntry } from './folder';
import type { NameInfo } from './rename';

const norm = (p: string) => p.replace(/\\/g, '/').normalize('NFC').toLowerCase();
const segs = (p: string) => p.split(/[\\/]/);

/**
 * 폴더의 실제 위치(라이브러리 경로 표기 그대로, 끝에 구분자 포함)를 추정한다.
 * 라이브러리 경로가 "…/폴더 안 경로"로 끝나는 곡을 세어 가장 많이 나온 앞부분을 고른다. 겹치는 곡이 없으면 undefined.
 */
export function guessPrefix(tracks: Track[], entries: FolderEntry[]): string | undefined {
  const paths = new Set(entries.map((e) => norm(e.path)));
  const count = new Map<string, { n: number; original: string }>();
  for (const t of tracks) {
    if (!t.location) continue;
    const parts = segs(t.location);
    const low = parts.map((s) => s.normalize('NFC').toLowerCase());
    // 끝에서부터 1, 2, … 단계 하위 경로를 폴더 안 경로와 비교
    for (let k = parts.length - 1; k >= 1; k--) {
      if (!paths.has(low.slice(k).join('/'))) continue;
      const sep = t.location.includes('\\') && !t.location.includes('/') ? '\\' : '/';
      const original = parts.slice(0, k).join(sep) + sep;
      const key = norm(original);
      const c = count.get(key);
      count.set(key, { n: (c?.n ?? 0) + 1, original: c?.original ?? original });
      break;
    }
  }
  let best: { n: number; original: string } | undefined;
  for (const c of count.values()) if (!best || c.n > best.n) best = c;
  return best?.original;
}

/** 폴더 위치 + 폴더 안 경로 → 라이브러리에 쓸 경로(폴더 위치의 구분자를 따른다) */
export function locationFor(prefix: string, path: string): string {
  const sep = prefix.includes('\\') && !prefix.includes('/') ? '\\' : '/';
  const base = /[\\/]$/.test(prefix) ? prefix : prefix + sep;
  return base + path.split('/').join(sep);
}

export interface Reconciled {
  /** 폴더 위치 아래에 있는 라이브러리 곡 수 */
  under: number;
  /** 파일이 제자리에 있는 곡 수 */
  ok: number;
  /** 폴더 위치 아래인데 파일이 없는 곡 */
  missing: Track[];
  /** 어느 곡도 가리키지 않는 폴더 안 파일 */
  orphans: FolderEntry[];
}

export function reconcile(tracks: Track[], entries: FolderEntry[], prefix: string): Reconciled {
  const p = norm(/[\\/]$/.test(prefix) ? prefix : `${prefix}/`);
  const byPath = new Map(entries.map((e) => [norm(e.path), e]));
  const used = new Set<string>();
  const missing: Track[] = [];
  let under = 0, ok = 0;
  for (const t of tracks) {
    if (!t.location) continue;
    const loc = norm(t.location);
    if (!loc.startsWith(p)) continue;
    under++;
    const rel = loc.slice(p.length);
    if (byPath.has(rel)) { ok++; used.add(rel); } else missing.push(t);
  }
  const orphans = entries.filter((e) => !used.has(norm(e.path)));
  return { under, ok, missing, orphans };
}

export type Strength = 'strong' | 'medium' | 'weak';

export interface Candidate {
  path: string;
  why: string;
  strength: Strength;
}

const fold = (s: string | undefined) =>
  (s ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const baseOf = (p: string) => segs(p).pop() ?? '';
const extOf = (p: string) => (/\.([^.]+)$/.exec(p)?.[1] ?? '').toLowerCase();
const RANK: Record<Strength, number> = { strong: 0, medium: 1, weak: 2 };

/**
 * 끊긴 곡마다 고아 파일 중 다시 이을 후보(최대 3개).
 * 같은 파일 이름(다른 폴더로 옮김) = 강함, 같은 아티스트·제목 = 강함(크기·형식도 같으면) 또는 보통, 같은 크기만 = 약함.
 */
export function suggestRelinks(missing: Track[], orphans: FolderEntry[], infos: Map<string, NameInfo>): Map<string, Candidate[]> {
  const byName = new Map<string, FolderEntry[]>();
  const byTags = new Map<string, FolderEntry[]>();
  const bySize = new Map<number, FolderEntry[]>();
  const push = <K,>(m: Map<K, FolderEntry[]>, k: K, e: FolderEntry) => (m.get(k) ?? m.set(k, []).get(k)!).push(e);
  for (const e of orphans) {
    push(byName, e.name.normalize('NFC').toLowerCase(), e);
    const i = infos.get(e.path);
    if (i?.artist && i.title) push(byTags, `${fold(i.artist)}|${fold(i.title)}`, e);
    push(bySize, e.size, e);
  }
  const out = new Map<string, Candidate[]>();
  for (const t of missing) {
    const found = new Map<string, Candidate>();
    const add = (e: FolderEntry, why: string, strength: Strength) => {
      const c = found.get(e.path);
      if (!c || RANK[strength] < RANK[c.strength]) found.set(e.path, { path: e.path, why: c ? `${c.why}, ${why}` : why, strength });
      else if (!c.why.includes(why)) c.why += `, ${why}`;
    };
    const name = baseOf(t.location ?? '');
    for (const e of byName.get(name.normalize('NFC').toLowerCase()) ?? []) add(e, '같은 파일 이름', 'strong');
    if (t.artist && t.title) {
      for (const e of byTags.get(`${fold(t.artist)}|${fold(t.title)}`) ?? []) {
        const sameSize = !!t.fileSizeBytes && t.fileSizeBytes === e.size;
        add(e, sameSize ? '같은 아티스트·제목·크기' : '같은 아티스트·제목', sameSize || extOf(e.name) === extOf(name) ? 'strong' : 'medium');
      }
    }
    if (t.fileSizeBytes) for (const e of bySize.get(t.fileSizeBytes) ?? []) add(e, '같은 크기', 'weak');
    const list = [...found.values()].sort((a, b) => RANK[a.strength] - RANK[b.strength] || a.path.localeCompare(b.path)).slice(0, 3);
    if (list.length) out.set(t.id, list);
  }
  return out;
}

/**
 * 자동으로 고를 후보: 강한 후보가 하나뿐이고, 그 파일이 다른 곡의 강한 후보가 아닐 때만.
 * 애매하면 고르지 않고 사람이 정하게 둔다.
 */
export function autoPicks(suggestions: Map<string, Candidate[]>): Map<string, string> {
  const strongOf = new Map<string, string[]>();
  for (const [id, list] of suggestions) {
    const strong = list.filter((c) => c.strength === 'strong');
    if (strong.length === 1) (strongOf.get(strong[0].path) ?? strongOf.set(strong[0].path, []).get(strong[0].path)!).push(id);
  }
  const out = new Map<string, string>();
  for (const [path, ids] of strongOf) if (ids.length === 1) out.set(ids[0], path);
  return out;
}

/** 고아 파일을 라이브러리에 넣을 수 있는 최소한의 곡 정보로 */
export function orphanTrack(e: FolderEntry, prefix: string, info?: NameInfo): Track {
  return {
    id: `orphan:${e.path}`,
    title: info?.title || e.name.replace(/\.[^.]+$/, ''),
    artist: info?.artist ?? '',
    album: info?.album,
    bpm: info?.bpm,
    camelot: info?.camelot,
    location: locationFor(prefix, e.path),
    fileSizeBytes: e.size,
    fileType: extOf(e.name),
    cues: [],
    beatgrid: [],
  };
}
