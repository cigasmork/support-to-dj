/**
 * 스템 분리 모델 목록과 내려받기·보관.
 * - 모델은 앱에 넣지 않고, 사용자가 화면에서 크기·라이선스를 보고 "받기"를 누를 때만 내려받는다.
 * - 받은 파일은 Cache Storage에 두고 다음부터는 다시 받지 않는다. 공개된 SHA-256으로 확인한다.
 * - 라이선스를 확인한 모델만 올린다(docs/plan/04-audio.md M8).
 */

export interface ModelFile {
  /** 스템 이름 */
  stem: string;
  url: string;
  bytes: number;
  sha256: string;
}

export interface ModelInfo {
  id: string;
  name: string;
  stems: string[];
  files: ModelFile[];
  license: string;
  source: string;
}

export const STEM_LABEL: Record<string, string> = {
  vocals: '보컬',
  drums: '드럼',
  bass: '베이스',
  other: '그 밖(신스·기타·피아노)',
  accompaniment: '반주',
};

const HF = 'https://huggingface.co/Best-Practice/spleeter-4stems-onnx/resolve/main';

export const SPLEETER_4STEMS: ModelInfo = {
  id: 'spleeter-4stems-fp16',
  name: 'Spleeter 4스템',
  stems: ['vocals', 'drums', 'bass', 'other'],
  files: [
    { stem: 'vocals', url: `${HF}/vocals.fp16.onnx`, bytes: 19714141, sha256: 'db47148ab1c52709ce694893f532c91abfe3edc4d46238939570e036a22878ca' },
    { stem: 'drums', url: `${HF}/drums.fp16.onnx`, bytes: 19714140, sha256: '7ae4002e5633634674f74dc3356d5875b0da894d59ce0f60e844bb8f9cb8aa92' },
    { stem: 'bass', url: `${HF}/bass.fp16.onnx`, bytes: 19714139, sha256: 'ba4c4949a27222492cca49859901a873b4b71461dc48c7c5a51f93d31eb11f55' },
    { stem: 'other', url: `${HF}/other.fp16.onnx`, bytes: 19714140, sha256: '3cc59116cb7195946ab9596d8ca25984d09c0f8a70db8cf85d063132f97bc61d' },
  ],
  license: '가중치: Deezer Spleeter(MIT, JOSS 논문에 명시) · ONNX 변환: Apache-2.0',
  source: 'huggingface.co/Best-Practice/spleeter-4stems-onnx',
};

export const MODELS: ModelInfo[] = [SPLEETER_4STEMS];

export const modelMB = (m: ModelInfo) => Math.round(m.files.reduce((a, f) => a + f.bytes, 0) / 1024 / 1024);

const CACHE = 'crate-reader-models-v1';

async function cached(url: string): Promise<ArrayBuffer | undefined> {
  try {
    const c = await caches.open(CACHE);
    const r = await c.match(url);
    return r ? await r.arrayBuffer() : undefined;
  } catch {
    return undefined;
  }
}

export async function isModelCached(m: ModelInfo): Promise<boolean> {
  try {
    const c = await caches.open(CACHE);
    for (const f of m.files) if (!(await c.match(f.url))) return false;
    return true;
  } catch {
    return false;
  }
}

async function sha256Hex(buf: ArrayBuffer): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', buf));
  return Array.from(d, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** 모델 파일을 모두 받는다(이미 받은 것은 보관본). 반환: 스템 → 파일 내용 */
export async function loadModel(m: ModelInfo, onProgress?: (fraction: number) => void, signal?: AbortSignal): Promise<Record<string, ArrayBuffer>> {
  const total = m.files.reduce((a, f) => a + f.bytes, 0);
  let done = 0;
  const out: Record<string, ArrayBuffer> = {};
  for (const f of m.files) {
    const hit = await cached(f.url);
    if (hit) {
      out[f.stem] = hit;
      done += f.bytes;
      onProgress?.(done / total);
      continue;
    }
    const res = await fetch(f.url, { signal });
    if (!res.ok || !res.body) throw new Error(`모델 파일을 받지 못했어요(${f.stem}, HTTP ${res.status}).`);
    const reader = res.body.getReader();
    const buf = new Uint8Array(f.bytes);
    let got = 0;
    const parts: Uint8Array[] = [];
    for (;;) {
      const { done: end, value } = await reader.read();
      if (end) break;
      if (got + value.length <= buf.length) buf.set(value, got);
      else parts.push(value);
      got += value.length;
      onProgress?.(Math.min(1, (done + got) / total));
    }
    if (got !== f.bytes || parts.length) throw new Error(`모델 파일 크기가 예상과 달라요(${f.stem}).`);
    if ((await sha256Hex(buf.buffer)) !== f.sha256) throw new Error(`모델 파일이 예상과 달라요(${f.stem}, 체크섬 불일치).`);
    try {
      const c = await caches.open(CACHE);
      await c.put(f.url, new Response(buf, { headers: { 'content-type': 'application/octet-stream' } }));
    } catch {
      /* 보관 못 해도 이번에는 쓴다 */
    }
    out[f.stem] = buf.buffer;
    done += f.bytes;
  }
  return out;
}

export async function forgetModel(m: ModelInfo): Promise<void> {
  try {
    const c = await caches.open(CACHE);
    for (const f of m.files) await c.delete(f.url);
  } catch {
    /* 없으면 그만 */
  }
}
