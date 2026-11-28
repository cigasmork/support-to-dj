import { convertToFlac, inspectAudio, type ConvertResult, type InspectResult } from './convert';
import type { Level } from './encoder';
import type { AudioTags, Picture } from './types';

export type AudioWorkerRequest =
  | { type: 'inspect'; id: number; buffer: ArrayBuffer }
  | { type: 'convert'; id: number; buffer: ArrayBuffer; tags: AudioTags; picture?: Picture; level: Level };

export type AudioWorkerResponse =
  | { type: 'inspected'; id: number; result: InspectResult }
  | { type: 'progress'; id: number; fraction: number; stage: 'encode' | 'verify' }
  | { type: 'converted'; id: number; result: ConvertResult }
  | { type: 'error'; id: number; message: string };

const scope = self as unknown as {
  onmessage: ((e: MessageEvent<AudioWorkerRequest>) => void) | null;
  postMessage(message: AudioWorkerResponse, transfer?: Transferable[]): void;
};

scope.onmessage = (e) => {
  const req = e.data;
  try {
    const bytes = new Uint8Array(req.buffer);
    if (req.type === 'inspect') {
      scope.postMessage({ type: 'inspected', id: req.id, result: inspectAudio(bytes) });
    } else {
      let last = 0;
      const result = convertToFlac(bytes, req.tags, req.picture, {
        level: req.level,
        onProgress: (fraction, stage) => {
          const now = performance.now();
          if (now - last > 100 || fraction >= 1) {
            last = now;
            scope.postMessage({ type: 'progress', id: req.id, fraction, stage });
          }
        },
      });
      scope.postMessage({ type: 'converted', id: req.id, result }, [result.flac.buffer]);
    }
  } catch (err) {
    scope.postMessage({ type: 'error', id: req.id, message: err instanceof Error ? err.message : String(err) });
  }
};
