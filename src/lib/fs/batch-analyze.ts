/**
 * 폴더 전체 분석 대기열. 한 곡씩 분석하고, 파일에 쓸 값(키·에너지·BPM)만 남긴다.
 * - 분석 결과는 분석기(client.ts)가 IndexedDB에 저장하므로, 멈췄다가(또는 새로 고친 뒤) 다시 돌리면 끝난 곡은 바로 넘어간다.
 * - "이미 키·에너지가 있는 곡 건너뛰기"를 켜면 태그 부분만 읽어 보고 분석하지 않는다.
 * 화면을 떠났다 돌아와도 이어지도록 모듈에 둔다.
 */
import type { AnalysisResult } from '../audio/analyze';
import type { FolderEntry } from './folder';
import type { FileTags } from './rename';

/** 파일에 쓸 값을 만드는 데 필요한 부분만 */
export interface SlimResult {
  key?: { camelot: string };
  structure?: Pick<NonNullable<AnalysisResult['structure']>, 'energy' | 'features'>;
  bpm?: number;
}

export interface BatchState {
  running: boolean;
  stopping: boolean;
  total: number;
  /** 분석이 끝난 곡(저장된 결과 포함) */
  done: number;
  /** 태그가 이미 있어 건너뛴 곡 */
  skipped: number;
  failed: { path: string; reason: string }[];
  current?: string;
  /** 실제로 분석한 곡(저장된 결과·건너뜀 제외)에 걸린 시간(ms), 최근 것만 */
  slow: number[];
  startedAt?: number;
  finishedAt?: number;
}

export interface BatchDeps {
  analyze: (file: File) => Promise<AnalysisResult | undefined>;
  readTags: (file: File) => Promise<FileTags>;
}

export const slim = (r: AnalysisResult): SlimResult => ({
  key: r.key ? { camelot: r.key.camelot } : undefined,
  structure: r.structure ? { energy: r.structure.energy, features: r.structure.features } : undefined,
  bpm: r.tempo?.bpm,
});

const stampOf = (e: FolderEntry) => `${e.size}:${e.lastModified}`;
const IDLE: BatchState = { running: false, stopping: false, total: 0, done: 0, skipped: 0, failed: [], slow: [] };
/** 이보다 빨리 끝나면 저장된 결과를 쓴 것으로 보고 남은 시간 계산에서 뺀다 */
const FAST_MS = 400;
const KEEP_SLOW = 15;

export function createBatch(deps: BatchDeps) {
  let state: BatchState = IDLE;
  /** 경로 → 결과(파일 크기·수정 시각이 같을 때만 유효) */
  const results = new Map<string, { stamp: string; result: SlimResult }>();
  const listeners = new Set<() => void>();
  const set = (p: Partial<BatchState>) => { state = { ...state, ...p }; listeners.forEach((l) => l()); };

  return {
    subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; },
    get: () => state,
    /** 지금 파일에 맞는 결과만 */
    resultOf(e: FolderEntry): SlimResult | undefined {
      const r = results.get(e.path);
      return r?.stamp === stampOf(e) ? r.result : undefined;
    },
    /** 다른 곳(곡 골라 분석)에서 나온 결과도 같은 표에 넣는다 */
    put(e: FolderEntry, r: AnalysisResult) { results.set(e.path, { stamp: stampOf(e), result: slim(r) }); },
    reset() { if (!state.running) { results.clear(); set(IDLE); } },
    stop() { if (state.running) set({ stopping: true }); },
    async run(entries: FolderEntry[], opts: { skipTagged: boolean }) {
      if (state.running) return;
      set({ ...IDLE, running: true, total: entries.length, startedAt: Date.now() });
      let done = 0, skipped = 0;
      const failed: BatchState['failed'] = [];
      const slow: number[] = [];
      for (const e of entries) {
        if (state.stopping) break;
        set({ current: e.path });
        try {
          if (results.get(e.path)?.stamp === stampOf(e)) { done++; continue; }
          const file = await e.handle.getFile();
          if (opts.skipTagged) {
            const t = await deps.readTags(file);
            if (t.key && t.energy !== undefined) { skipped++; continue; }
          }
          const t0 = Date.now();
          const r = await deps.analyze(file);
          if (!r) throw new Error('취소됨');
          const took = Date.now() - t0;
          if (took >= FAST_MS) { slow.push(took); if (slow.length > KEEP_SLOW) slow.shift(); }
          results.set(e.path, { stamp: stampOf(e), result: slim(r) });
          done++;
        } catch (err) {
          failed.push({ path: e.path, reason: err instanceof Error ? err.message : String(err) });
        } finally {
          set({ done, skipped, failed: [...failed], slow: [...slow] });
        }
      }
      set({ running: false, stopping: false, current: undefined, finishedAt: Date.now() });
    },
  };
}

export type Batch = ReturnType<typeof createBatch>;

/**
 * 남은 시간(초). 실제로 분석한 곡이 3곡 이상 모이기 전에는 모른다고 한다(처음 몇 곡이 저장된 결과로 빨리 끝나면 크게 틀린다).
 * 최근 분석 시간의 중간값 × 남은 곡 수. 남은 곡 중 저장된 결과가 있으면 실제로는 더 빨리 끝난다.
 */
export function etaSec(s: BatchState): number | undefined {
  const n = s.done + s.skipped + s.failed.length;
  if (!s.running || s.slow.length < 3) return undefined;
  const sorted = [...s.slow].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  return Math.round((median * (s.total - n)) / 1000);
}
