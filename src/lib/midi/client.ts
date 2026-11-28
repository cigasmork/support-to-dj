/** 오디오 → MIDI(메인 스레드 쪽): 스테레오 → 22,050Hz 모노 → 워커 */
import { resampleStereo } from '../stems/client';
import { SR, type NoteEvent } from './basicpitch';
import type { MidiRequest, MidiResponse } from './worker';

let worker: Worker | undefined;

export async function toMidiNotes(L: Float32Array, R: Float32Array, rate: number, onProgress?: (d: number, t: number) => void): Promise<{ notes: NoteEvent[]; ms: number }> {
  const [l, r] = await resampleStereo(L, R, rate, SR);
  const mono = new Float32Array(l.length);
  for (let i = 0; i < mono.length; i++) mono[i] = (l[i] + r[i]) / 2;
  worker ??= new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  const w = worker;
  return new Promise((resolve, reject) => {
    w.onmessage = (e: MessageEvent<MidiResponse>) => {
      const m = e.data;
      if (m.type === 'progress') onProgress?.(m.done, m.total);
      else if (m.type === 'done') resolve({ notes: m.notes, ms: m.ms });
      else reject(new Error(m.message));
    };
    w.onerror = (e) => reject(new Error(e.message || '워커 오류'));
    w.postMessage({ mono } satisfies MidiRequest, [mono.buffer]);
  });
}
