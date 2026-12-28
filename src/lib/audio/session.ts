/**
 * 이번 탭에서 넣은 오디오 파일과 분석 상태. 화면을 떠났다 돌아와도 남도록 컴포넌트 밖에 둔다.
 * (분석 결과 자체는 IndexedDB에도 저장돼서, 같은 파일을 다시 넣으면 바로 나온다.)
 */
import type { AnalysisResult } from './analyze';
import { Analyzer, type Stage } from './client';

export interface AudioItem {
  id: number;
  file: File;
  stage: Stage;
  result?: AnalysisResult;
  error?: string;
}

let items: AudioItem[] = [];
let nextId = 1;
let analyzer: Analyzer | undefined;
const listeners = new Set<() => void>();

/** 분석기는 하나만 둔다(한 번에 한 곡씩이라 메모리를 아낀다). 폴더 전체 분석도 같은 대기열을 쓴다 */
export const sharedAnalyzer = () => (analyzer ??= new Analyzer());

const emit = () => listeners.forEach((l) => l());
const patch = (id: number, p: Partial<AudioItem>) => {
  items = items.map((it) => (it.id === id ? { ...it, ...p } : it));
  emit();
};

export const audioSession = {
  subscribe(l: () => void) {
    listeners.add(l);
    return () => listeners.delete(l);
  },
  get: () => items,
  add(files: File[], force = false) {
    const analyzer = sharedAnalyzer();
    const added: AudioItem[] = files.map((file) => ({ id: nextId++, file, stage: 'queued' as Stage }));
    items = [...items, ...added];
    emit();
    for (const it of added) {
      analyzer
        .analyze(it.file, (stage) => patch(it.id, { stage }), { force })
        .then((result) => patch(it.id, result ? { result } : { stage: 'error', error: '취소됨' }))
        .catch((e) => patch(it.id, { stage: 'error', error: e instanceof Error ? e.message : String(e) }));
    }
    return added.map((a) => a.id);
  },
  reanalyze(id: number) {
    const it = items.find((x) => x.id === id);
    if (!it) return;
    items = items.filter((x) => x.id !== id);
    return audioSession.add([it.file], true)[0];
  },
  remove(id: number) {
    const it = items.find((x) => x.id === id);
    if (it && !it.result) analyzer?.cancel(it.file);
    items = items.filter((x) => x.id !== id);
    emit();
  },
  clear() {
    for (const it of items) if (!it.result) analyzer?.cancel(it.file);
    items = [];
    emit();
  },
};
