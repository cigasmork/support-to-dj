/**
 * 긴 곡을 겹치는 조각으로 나눠 모델에 넣고, 결과를 겹친 구간에서 서서히 섞어 이어 붙인다.
 * 모델 입력 크기가 정해져 있고(메모리·GPU 한도), 조각 경계에서 소리가 끊기지 않게 하려고.
 *
 * 가중치: 조각마다 가운데는 1, 겹친 양 끝은 선형으로 0까지(사다리꼴). 겹친 곳의 가중치 합으로 나눠서
 * 어떤 모델이든(입력을 그대로 내보내는 모델이면) 원래 신호가 정확히 되살아난다.
 */

export interface Chunk {
  start: number;
  /** 실제 신호 길이(마지막 조각은 짧을 수 있다. 모델에는 size까지 0으로 채워서 넣는다) */
  length: number;
}

export function planChunks(total: number, size: number, overlap: number): Chunk[] {
  if (overlap >= size) throw new Error('겹침은 조각보다 짧아야 합니다.');
  const step = size - overlap;
  const out: Chunk[] = [];
  for (let s = 0; s < total; s += step) {
    out.push({ start: s, length: Math.min(size, total - s) });
    if (s + size >= total) break;
  }
  return out;
}

/** 조각 안 위치 i의 가중치(사다리꼴). 첫·마지막 조각의 바깥쪽 끝은 1 */
export function chunkWeight(i: number, len: number, overlap: number, first: boolean, last: boolean): number {
  if (overlap <= 0) return 1;
  if (!first && i < overlap) return (i + 1) / (overlap + 1);
  if (!last && i >= len - overlap) return (len - i) / (overlap + 1);
  return 1;
}

export interface SeparateModel {
  name: string;
  /** 출력 스템 이름(예: vocals, accompaniment) */
  stems: string[];
  sampleRate: number;
  /** 조각 길이(샘플) */
  chunk: number;
  /** 겹침(샘플) */
  overlap: number;
  /** 스테레오 조각(채널 2개, 길이 chunk) → 스템마다 스테레오 */
  run(input: Float32Array[]): Promise<Float32Array[][]>;
}

export interface Progress {
  done: number;
  total: number;
}

/**
 * 스테레오 신호를 모델로 나눈다. 반환: 스템마다 [왼쪽, 오른쪽].
 * signal로 취소할 수 있다(조각 사이에서 확인).
 */
export async function separate(
  channels: Float32Array[],
  model: SeparateModel,
  onProgress?: (p: Progress) => void,
  signal?: AbortSignal,
): Promise<Float32Array[][]> {
  const left = channels[0];
  const right = channels[1] ?? channels[0];
  const n = left.length;
  const chunks = planChunks(n, model.chunk, model.overlap);
  const out = model.stems.map(() => [new Float32Array(n), new Float32Array(n)]);
  const wsum = new Float32Array(n);
  for (let ci = 0; ci < chunks.length; ci++) {
    if (signal?.aborted) throw new DOMException('취소했어요.', 'AbortError');
    const c = chunks[ci];
    const inL = new Float32Array(model.chunk);
    const inR = new Float32Array(model.chunk);
    inL.set(left.subarray(c.start, c.start + c.length));
    inR.set(right.subarray(c.start, c.start + c.length));
    const res = await model.run([inL, inR]);
    const first = ci === 0;
    const last = ci === chunks.length - 1;
    for (let i = 0; i < c.length; i++) {
      const w = chunkWeight(i, c.length, model.overlap, first, last);
      wsum[c.start + i] += w;
      for (let s = 0; s < out.length; s++) {
        out[s][0][c.start + i] += w * res[s][0][i];
        out[s][1][c.start + i] += w * res[s][1][i];
      }
    }
    onProgress?.({ done: ci + 1, total: chunks.length });
  }
  for (let i = 0; i < n; i++) {
    const w = wsum[i] || 1;
    for (const st of out) {
      st[0][i] /= w;
      st[1][i] /= w;
    }
  }
  return out;
}
