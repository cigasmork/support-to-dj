import { describe, expect, it } from 'vitest';
import type { AnalysisResult } from '../../audio/analyze';
import { createBatch, etaSec } from '../batch-analyze';
import type { DirHandleLike, FolderEntry } from '../folder';

const parent = { kind: 'directory', name: 'M' } as unknown as DirHandleLike;
const entry = (path: string, size = 10): FolderEntry => ({ path, name: path, size, lastModified: 1, parent, handle: { kind: 'file', name: path, getFile: async () => new File([new Uint8Array(size)], path) } });
const result = (camelot: string) => ({ key: { camelot }, structure: { energy: 6, features: undefined }, tempo: { bpm: 124 } }) as unknown as AnalysisResult;

describe('폴더 전체 분석 대기열', () => {
  it('태그가 있는 곡은 건너뛰고, 실패는 모으고, 결과는 파일이 그대로일 때만 쓴다', async () => {
    const analyzed: string[] = [];
    const b = createBatch({
      analyze: async (f) => { analyzed.push(f.name); if (f.name === 'bad.mp3') throw new Error('디코딩 실패'); return result('8A'); },
      readTags: async (f) => (f.name === 'tagged.mp3' ? { key: '8A', energy: 5 } : {}),
    });
    const es = [entry('a.mp3'), entry('tagged.mp3'), entry('bad.mp3')];
    await b.run(es, { skipTagged: true });
    expect(analyzed).toEqual(['a.mp3', 'bad.mp3']);
    expect(b.get()).toMatchObject({ running: false, total: 3, done: 1, skipped: 1, failed: [{ path: 'bad.mp3', reason: '디코딩 실패' }] });
    expect(b.resultOf(es[0])).toEqual({ key: { camelot: '8A' }, structure: { energy: 6, features: undefined }, bpm: 124 });
    expect(b.resultOf(entry('a.mp3', 99))).toBeUndefined(); // 파일이 바뀌면 버린다

    // 다시 돌리면 끝난 곡은 넘어간다
    analyzed.length = 0;
    await b.run(es, { skipTagged: false });
    expect(analyzed).toEqual(['tagged.mp3', 'bad.mp3']);
  });

  it('멈추면 지금 곡까지만 하고 선다', async () => {
    let n = 0;
    const b = createBatch({ analyze: async () => { if (++n === 2) b.stop(); return result('1A'); }, readTags: async () => ({}) });
    await b.run([entry('1'), entry('2'), entry('3'), entry('4')], { skipTagged: false });
    expect(n).toBe(2);
    expect(b.get()).toMatchObject({ running: false, done: 2 });
  });

  it('남은 시간: 실제로 분석한 곡이 3곡 모이기 전에는 모른다, 그 뒤엔 중간값으로', () => {
    const base = { running: true, stopping: false, total: 100, done: 10, skipped: 0, failed: [], startedAt: 0 };
    expect(etaSec({ ...base, slow: [] })).toBeUndefined(); // 저장된 결과로 10곡이 금방 끝나도 3초 같은 값을 내지 않는다
    expect(etaSec({ ...base, slow: [2000, 3000] })).toBeUndefined();
    expect(etaSec({ ...base, slow: [2000, 3000, 60000] })).toBe(270); // 중간값 3초 × 90곡
  });

  it('저장된 결과처럼 빨리 끝난 곡은 시간 표본에서 뺀다', async () => {
    const b = createBatch({ analyze: async () => result('1A'), readTags: async () => ({}) });
    await b.run([entry('1'), entry('2')], { skipTagged: false });
    expect(b.get().slow).toEqual([]);
  });
});
