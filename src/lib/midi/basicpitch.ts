/**
 * Spotify basic-pitch(Apache-2.0) 오디오 → 음표. 모델(nmp.onnx, 225KB)은 앱에 포함하고(라이선스: model/LICENSE-basic-pitch.txt),
 * 전·후처리는 공식 Python 코드(basic_pitch/inference.py, note_creation.py)를 그대로 옮겼다.
 *   - 22,050Hz 모노, 창 43,844샘플(2초 − 256), 겹침 30프레임(7,680샘플), 앞에 3,840샘플 0
 *   - 출력(창마다 172프레임): note·onset [172, 88], contour [172, 264]. 앞뒤 15프레임씩 버리고 잇는다
 *   - 음표: 시작 확률 봉우리 ≥ 0.5에서 출발, 울림 < 0.3이 11프레임 이어질 때까지. 127.7ms 이하 버림.
 *     울림 변화로 시작을 더 찾고(infer onsets), 남은 울림에서 음을 더 찾는다(melodia trick)
 */

export const SR = 22050;
export const FFT_HOP = 256;
export const N_SAMPLES = SR * 2 - FFT_HOP; // 43844
const FPS = Math.floor(SR / FFT_HOP); // 86
const ANNOT_N_FRAMES = FPS * 2; // 172
const OVERLAP_FRAMES = 30;
const OVERLAP_LEN = OVERLAP_FRAMES * FFT_HOP; // 7680
export const HOP_SIZE = N_SAMPLES - OVERLAP_LEN; // 36164
const N_PITCH = 88;
const MIDI_OFFSET = 21;
const MAX_FREQ_IDX = 87;
const MAGIC_ALIGNMENT_OFFSET = 0.0018;

export const DEFAULTS = { onsetThresh: 0.5, frameThresh: 0.3, minNoteMs: 127.7, energyTol: 11 };

export interface ModelOut {
  note: Float32Array; // 172×88
  onset: Float32Array; // 172×88
}

export interface NoteEvent {
  startSec: number;
  endSec: number;
  pitch: number; // MIDI 번호
  /** 0~1 */
  amplitude: number;
}

/** 모델에 넣을 창들(앞에 겹침의 절반만큼 0) */
export function windows(audio: Float32Array): Float32Array[] {
  const padded = new Float32Array(audio.length + OVERLAP_LEN / 2);
  padded.set(audio, OVERLAP_LEN / 2);
  const out: Float32Array[] = [];
  for (let i = 0; i < padded.length; i += HOP_SIZE) {
    const w = new Float32Array(N_SAMPLES);
    w.set(padded.subarray(i, i + N_SAMPLES));
    out.push(w);
  }
  return out;
}

/** 창별 출력 → 이어 붙인 프레임 × 88(앞뒤 겹침 프레임을 버리고 원래 길이에 맞춰 자른다) */
export function unwrap(outs: Float32Array[], originalLength: number, width = N_PITCH): Float32Array {
  const olap = OVERLAP_FRAMES / 2;
  const per = ANNOT_N_FRAMES - OVERLAP_FRAMES; // 142
  const total = Math.floor((originalLength / HOP_SIZE) * per);
  const out = new Float32Array(Math.min(total, outs.length * per) * width);
  let row = 0;
  for (const o of outs) {
    for (let f = olap; f < ANNOT_N_FRAMES - olap && row < out.length / width; f++, row++) out.set(o.subarray(f * width, (f + 1) * width), row * width);
  }
  return out;
}

/** 프레임 번호 → 초(공식 코드의 창 보정 포함) */
export function frameToSec(i: number): number {
  const win = Math.floor(i / ANNOT_N_FRAMES);
  const offset = (FFT_HOP / SR) * (ANNOT_N_FRAMES - N_SAMPLES / FFT_HOP) + MAGIC_ALIGNMENT_OFFSET;
  return (i * FFT_HOP) / SR - offset * win;
}

/** 울림의 큰 변화로 시작을 더 찾는다(get_infered_onsets, n_diff = 2) */
function inferOnsets(onsets: Float32Array, frames: Float32Array, n: number): Float32Array {
  const diff = new Float32Array(frames.length);
  let maxDiff = 0;
  let maxOn = 0;
  for (const v of onsets) if (v > maxOn) maxOn = v;
  for (let t = 0; t < n; t++)
    for (let p = 0; p < N_PITCH; p++) {
      const i = t * N_PITCH + p;
      const cur = frames[i];
      const d1 = cur - (t >= 1 ? frames[i - N_PITCH] : 0);
      const d2 = cur - (t >= 2 ? frames[i - 2 * N_PITCH] : 0);
      let d = Math.min(d1, d2);
      if (d < 0 || t < 2) d = 0;
      diff[i] = d;
      if (d > maxDiff) maxDiff = d;
    }
  const out = new Float32Array(onsets.length);
  for (let i = 0; i < out.length; i++) out[i] = Math.max(onsets[i], maxDiff > 0 ? (maxOn * diff[i]) / maxDiff : 0);
  return out;
}

export function notesFrom(frames: Float32Array, onsetsRaw: Float32Array, opts = DEFAULTS): NoteEvent[] {
  const n = frames.length / N_PITCH;
  const minLen = Math.round((opts.minNoteMs / 1000) * (SR / FFT_HOP));
  const onsets = inferOnsets(onsetsRaw, frames, n);
  const remaining = Float32Array.from(frames);
  // 시간 축으로 국소 최대인 시작 확률(argrelmax: 앞뒤 프레임보다 엄격히 큼)
  const starts: [number, number][] = [];
  for (let t = 1; t < n - 1; t++)
    for (let p = 0; p < N_PITCH; p++) {
      const v = onsets[t * N_PITCH + p];
      if (v >= opts.onsetThresh && v > onsets[(t - 1) * N_PITCH + p] && v > onsets[(t + 1) * N_PITCH + p]) starts.push([t, p]);
    }
  // 공식 코드처럼 시간 역순(같은 시각이면 높은 음부터)
  starts.sort((a, b) => b[0] - a[0] || b[1] - a[1]);
  const events: [number, number, number, number][] = [];
  const zero = (t0: number, t1: number, p: number) => {
    for (let t = t0; t < t1; t++) {
      remaining[t * N_PITCH + p] = 0;
      if (p < MAX_FREQ_IDX) remaining[t * N_PITCH + p + 1] = 0;
      if (p > 0) remaining[t * N_PITCH + p - 1] = 0;
    }
  };
  const meanAmp = (t0: number, t1: number, p: number) => {
    let s = 0;
    for (let t = t0; t < t1; t++) s += frames[t * N_PITCH + p];
    return t1 > t0 ? s / (t1 - t0) : 0;
  };
  for (const [start, p] of starts) {
    if (start >= n - 1) continue;
    let i = start + 1;
    let k = 0;
    while (i < n - 1 && k < opts.energyTol) {
      if (remaining[i * N_PITCH + p] < opts.frameThresh) k++;
      else k = 0;
      i++;
    }
    i -= k;
    if (i - start <= minLen) continue;
    zero(start, i, p);
    events.push([start, i, p + MIDI_OFFSET, meanAmp(start, i, p)]);
  }
  // 멜로디아 트릭: 남은 울림 중 가장 센 곳에서 앞뒤로 넓혀 음을 더 찾는다
  for (;;) {
    let best = -1;
    let bi = -1;
    for (let i = 0; i < remaining.length; i++)
      if (remaining[i] > best) {
        best = remaining[i];
        bi = i;
      }
    if (best <= opts.frameThresh) break;
    const mid = Math.floor(bi / N_PITCH);
    const p = bi % N_PITCH;
    remaining[bi] = 0;
    let i = mid + 1;
    let k = 0;
    while (i < n - 1 && k < opts.energyTol) {
      if (remaining[i * N_PITCH + p] < opts.frameThresh) k++;
      else k = 0;
      zero(i, i + 1, p);
      i++;
    }
    const end = i - 1 - k;
    i = mid - 1;
    k = 0;
    while (i > 0 && k < opts.energyTol) {
      if (remaining[i * N_PITCH + p] < opts.frameThresh) k++;
      else k = 0;
      zero(i, i + 1, p);
      i--;
    }
    const start = i + 1 + k;
    if (end - start <= minLen) continue;
    events.push([start, end, p + MIDI_OFFSET, meanAmp(start, end, p)]);
  }
  return events
    .map(([s, e, pitch, amp]) => ({ startSec: round4(frameToSec(s)), endSec: round4(frameToSec(e)), pitch, amplitude: Math.round(amp * 1000) / 1000 }))
    .sort((a, b) => a.startSec - b.startSec || a.pitch - b.pitch);
}

/** 모노 22,050Hz → 음표. run은 창 하나를 모델에 넣고 note·onset을 돌려준다 */
export async function transcribe(audio: Float32Array, run: (w: Float32Array) => Promise<ModelOut>, onProgress?: (done: number, total: number) => void): Promise<NoteEvent[]> {
  const ws = windows(audio);
  const notes: Float32Array[] = [];
  const onsets: Float32Array[] = [];
  for (let i = 0; i < ws.length; i++) {
    const o = await run(ws[i]);
    notes.push(o.note);
    onsets.push(o.onset);
    onProgress?.(i + 1, ws.length);
  }
  return notesFrom(unwrap(notes, audio.length), unwrap(onsets, audio.length));
}

const round4 = (n: number) => Math.round(n * 10000) / 10000;

export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const noteName = (midi: number) => `${NOTE_NAMES[midi % 12]}${Math.floor(midi / 12) - 1}`;
