/// <reference lib="webworker" />
import { analyzeDecoded, decodeLossless, type AnalysisResult } from './analyze';

export type AnalyzeRequest =
  | { type: 'file'; id: number; name: string; size: number; buffer: ArrayBuffer }
  | { type: 'pcm'; id: number; name: string; size: number; sampleRate: number; channels: Float32Array[] };

export type AnalyzeResponse =
  | { type: 'stage'; id: number; stage: 'decode' | 'loudness' | 'spectrum' | 'rhythm' }
  | { type: 'done'; id: number; result: AnalysisResult }
  /** 직접 디코딩할 수 없는 형식: 메인 스레드에서 브라우저로 디코딩해서 다시 보내 달라 */
  | { type: 'need-browser-decode'; id: number }
  | { type: 'error'; id: number; message: string };

const scope = self as unknown as {
  onmessage: ((e: MessageEvent<AnalyzeRequest>) => void) | null;
  postMessage(message: AnalyzeResponse): void;
};

scope.onmessage = (e) => {
  const req = e.data;
  try {
    const stage = (s: 'loudness' | 'spectrum' | 'rhythm') => scope.postMessage({ type: 'stage', id: req.id, stage: s });
    if (req.type === 'file') {
      scope.postMessage({ type: 'stage', id: req.id, stage: 'decode' });
      // 우리 파서가 못 읽는 변형(ADPCM·μ-law WAV, 압축 AIFF-C 등)은 브라우저 디코딩으로 넘긴다
      let audio: ReturnType<typeof decodeLossless>;
      try {
        audio = decodeLossless(req.name, new Uint8Array(req.buffer));
      } catch {
        audio = undefined;
      }
      if (!audio) {
        scope.postMessage({ type: 'need-browser-decode', id: req.id });
        return;
      }
      const result = analyzeDecoded(audio, { name: req.name, size: req.size, lossless: true }, stage);
      scope.postMessage({ type: 'done', id: req.id, result });
    } else {
      const result = analyzeDecoded({ sampleRate: req.sampleRate, channels: req.channels }, { name: req.name, size: req.size, lossless: false }, stage);
      scope.postMessage({ type: 'done', id: req.id, result });
    }
  } catch (err) {
    scope.postMessage({ type: 'error', id: req.id, message: err instanceof Error ? err.message : String(err) });
  }
};
