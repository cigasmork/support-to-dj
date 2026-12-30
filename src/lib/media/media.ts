/**
 * 라이브러리 곡과 실제 음원 파일을 잇고, 곡마다 파형을 만들어 이 브라우저에 저장한다.
 * DJ 앱이 내보낸 라이브러리 파일에는 파형이 없어서, 사용자가 음악 폴더를 연결해야 만들 수 있다.
 * 화면을 옮겨도 이어지도록 컴포넌트 밖에 둔다. 파일은 읽기만 하고 밖으로 보내지 않는다.
 */
import type { Waveform } from '../audio/waveform';
import { waveOf, type WaveResult } from '../audio/wave-client';
import { AUDIO_EXT, ensurePermission, forgetFolder, pickFolder, recallFolder, rememberFolder, scanFolder, type DirHandleLike } from '../fs/folder';
import { sampleWave } from '../library/sample-wave';
import { matchFiles } from '../library/serato-merge';
import type { ParsedLibrary, Track } from '../library/types';
import { loadWaves, saveWave } from '../store/db';

interface MediaFile {
  path: string;
  getFile: () => Promise<File>;
}

export interface MediaState {
  /** 예시 라이브러리(음원이 없어서 예시 파형을 그린다) */
  sample: boolean;
  /** 연결한 폴더 */
  folder?: { name: string; files: number; matched: number };
  /** 전에 연결했지만 이번에 다시 허락이 필요한 폴더 이름 */
  known?: string;
  scanning: boolean;
  job?: { running: boolean; done: number; total: number; failed: { title: string; reason: string }[] };
  error?: string;
}

/** 폴더 정리 화면이 기억하는 폴더와 섞이지 않게 따로 둔다 */
const FOLDER_KEY = 'library-root';
/** 한 번에 디코딩하는 곡 수(메모리 때문에 적게) */
const LANES = 2;

/** 저장할 때 쓰는 이름. 경로를 그대로 남기지 않도록 해시로 바꾼다(53비트) */
export function waveKey(t: Pick<Track, 'id' | 'location'>): string {
  const s = t.location ?? `id:${t.id}`;
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

/** 이름만 같은 다른 곡인지. 길이를 알 때 3초(긴 곡은 2%)보다 많이 다르면 다른 파일로 본다 */
export const sameLength = (t: Pick<Track, 'durationSec'>, sec: number) => !t.durationSec || Math.abs(t.durationSec - sec) <= Math.max(3, t.durationSec * 0.02);

let state: MediaState = { sample: false, scanning: false };
const listeners = new Set<() => void>();
const set = (p: Partial<MediaState>) => {
  state = { ...state, ...p };
  listeners.forEach((l) => l());
};

let library: ParsedLibrary | undefined;
let folderName = '';
let files: MediaFile[] = [];
let byTrack = new Map<string, MediaFile>();
/** 바뀌면 돌던 작업이 멈춘다 */
let run = 0;
let recalled = false;
let urgent: string | undefined;
let order: string[] = [];

/* 파형 캐시: undefined = 아직 안 읽음, null = 없음 */
const waves = new Map<string, { wave: Waveform; size: number } | null>();
const waveListeners = new Map<string, Set<() => void>>();
let wanted = new Set<string>();
const notify = (key: string) => waveListeners.get(key)?.forEach((l) => l());

async function readSaved(keys: string[]) {
  const got = await loadWaves<{ wave: Waveform; size: number }>(keys);
  keys.forEach((k, i) => {
    if (!waves.get(k)) waves.set(k, got[i]?.wave ? got[i]! : null);
  });
}

const failReason = (e: unknown) => (e instanceof DOMException && e.name === 'EncodingError' ? '브라우저가 이 형식을 풀지 못해요' : e instanceof Error ? e.message : String(e));

function keep(t: Track, file: File, r: WaveResult) {
  if (!sameLength(t, r.durationSec)) {
    // 다른 곡이므로 재생도 되지 않게 연결을 푼다
    byTrack.delete(t.id);
    if (state.folder) set({ folder: { ...state.folder, matched: byTrack.size } });
    throw new Error('이름은 같지만 길이가 다른 파일이에요');
  }
  const key = waveKey(t);
  const v = { wave: r.wave, size: file.size };
  waves.set(key, v);
  notify(key);
  void saveWave(key, v);
}

async function build() {
  const me = ++run;
  const tracks = new Map((library?.tracks ?? []).filter((t) => byTrack.has(t.id)).map((t) => [t.id, t]));
  const keys = [...tracks.values()].map(waveKey);
  for (let i = 0; i < keys.length; i += 500) await readSaved(keys.slice(i, i + 500));
  if (me !== run) return;
  keys.forEach(notify);
  const left = new Set([...tracks.values()].filter((t) => !waves.get(waveKey(t))).map((t) => t.id));
  if (!left.size) return set({ job: undefined });
  const total = left.size;
  const failed: { title: string; reason: string }[] = [];
  let done = 0;
  set({ job: { running: true, done, total, failed } });
  const next = () => {
    const id = urgent && left.has(urgent) ? urgent : (order.find((x) => left.has(x)) ?? left.values().next().value);
    if (id !== undefined) left.delete(id);
    return id;
  };
  await Promise.all(
    Array.from({ length: LANES }, async () => {
      for (let id = next(); id !== undefined && me === run; id = next()) {
        const t = tracks.get(id)!;
        try {
          if (!waves.get(waveKey(t))) {
            const file = await byTrack.get(id)!.getFile();
            keep(t, file, await waveOf(file));
          }
        } catch (e) {
          failed.push({ title: t.title, reason: failReason(e) });
        }
        if (me === run) set({ job: { running: true, done: ++done, total, failed: [...failed] } });
      }
    }),
  );
  if (me === run) set({ job: { running: false, done, total, failed } });
}

function attach() {
  byTrack = matchFiles(library?.tracks ?? [], files);
  set({ scanning: false, error: undefined, known: undefined, folder: { name: folderName, files: files.length, matched: byTrack.size } });
  void build();
}

async function open(dir: DirHandleLike) {
  const lib = library;
  set({ scanning: true, error: undefined });
  try {
    const entries = await scanFolder(dir);
    if (lib !== library && !library) return set({ scanning: false });
    folderName = dir.name;
    files = entries.map((e) => ({ path: `${dir.name}/${e.path}`, getFile: () => e.handle.getFile() }));
    attach();
  } catch (e) {
    set({ scanning: false, error: `폴더를 읽지 못했어요(${failReason(e)}).` });
  }
}

export const media = {
  subscribe(l: () => void) {
    listeners.add(l);
    return () => void listeners.delete(l);
  },
  get: () => state,

  /** 보고 있는 라이브러리가 바뀔 때마다 부른다 */
  setLibrary(lib: ParsedLibrary | undefined, sample: boolean) {
    if (lib === library && sample === state.sample) return;
    // 태그만 채운 같은 라이브러리면 돌던 작업을 그대로 둔다
    const same = !!lib && !!library && sample === state.sample && lib.tracks.length === library.tracks.length && lib.tracks.every((t, i) => t.id === library!.tracks[i].id && t.location === library!.tracks[i].location);
    library = lib;
    if (same) return;
    run++;
    byTrack = new Map();
    order = [];
    set({ sample, job: undefined, folder: undefined, error: undefined });
    if (!lib || sample) return;
    if (files.length) return attach();
    if (recalled) return;
    recalled = true;
    void recallFolder(FOLDER_KEY).then(async (dir) => {
      if (!dir || files.length || state.sample) return void (recalled = !!dir && !state.sample);
      if (await ensurePermission(dir, 'read', false).catch(() => false)) await open(dir);
      else set({ known: dir.name });
    });
  },

  /** 버튼 클릭 안에서 부른다. 폴더 선택 창이 없는 브라우저면 false(파일 선택으로 대신한다) */
  async connect(): Promise<boolean> {
    if (!('showDirectoryPicker' in globalThis)) return false;
    try {
      const old = state.known ? await recallFolder(FOLDER_KEY) : undefined;
      const dir = old && (await ensurePermission(old, 'read')) ? old : await pickFolder('read');
      if (dir) {
        void rememberFolder(dir, FOLDER_KEY);
        await open(dir);
      }
    } catch (e) {
      set({ error: `폴더를 열지 못했어요(${failReason(e)}).` });
    }
    return true;
  },
  connectFiles(list: File[]) {
    const audio = list.filter((f) => AUDIO_EXT.test(f.name));
    if (!audio.length) return set({ error: '이 폴더에서 음원 파일을 찾지 못했어요.' });
    files = audio.map((f) => ({ path: f.webkitRelativePath || f.name, getFile: async () => f }));
    folderName = files[0].path.split('/')[0];
    attach();
  },
  disconnect() {
    run++;
    files = [];
    byTrack = new Map();
    void forgetFolder(FOLDER_KEY);
    set({ folder: undefined, known: undefined, job: undefined, error: undefined });
  },
  /** 파형 만들기를 멈춘다. 만든 것은 남고, resume으로 나머지를 이어서 만든다 */
  stop() {
    run++;
    if (state.job) set({ job: { ...state.job, running: false } });
  },
  resume: () => void build(),
  /** 화면에 보이는 순서대로 먼저 만든다 */
  setOrder(ids: string[]) {
    order = ids;
  },

  hasFile: (id: string) => byTrack.has(id),
  async fileOf(id: string): Promise<File | undefined> {
    return byTrack.get(id)?.getFile();
  },
  /** 고른 곡의 확대 파형. 작은 파형이 아직 없었으면 함께 저장한다 */
  async detailOf(t: Track): Promise<Waveform | undefined> {
    if (state.sample) return sampleWave(t, Math.ceil((t.durationSec ?? 360) * 50));
    urgent = t.id;
    const file = await media.fileOf(t.id);
    if (!file) return undefined;
    const r = await waveOf(file, true);
    keep(t, file, r);
    return r.detail;
  },

  /** 곡의 파형. 아직 안 읽었으면 저장소에서 읽고 구독자에게 알린다 */
  wave(t: Track): Waveform | null | undefined {
    const key = waveKey(t);
    if (state.sample) {
      const k = `sample:${key}`;
      if (!waves.has(k)) waves.set(k, { wave: sampleWave(t), size: 0 });
      return waves.get(k)!.wave;
    }
    const v = waves.get(key);
    if (v !== undefined) return v?.wave ?? null;
    if (!wanted.size)
      queueMicrotask(async () => {
        const keys = [...wanted];
        wanted = new Set();
        await readSaved(keys);
        keys.forEach(notify);
      });
    wanted.add(key);
    return undefined;
  },
  subscribeWave(t: Track, l: () => void) {
    const key = waveKey(t);
    const s = waveListeners.get(key) ?? waveListeners.set(key, new Set()).get(key)!;
    s.add(l);
    return () => {
      s.delete(l);
      if (!s.size) waveListeners.delete(key);
    };
  },
};
