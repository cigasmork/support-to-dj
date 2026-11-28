import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { frameToSec, HOP_SIZE, N_SAMPLES, noteName, SR, transcribe, unwrap, windows, type ModelOut } from '../basicpitch';
import { writeMidi } from '../smf';

/** 피아노 비슷한 음(배음 4개, 감쇠) */
function tone(x: Float32Array, midi: number, start: number, dur: number, amp = 0.3) {
  const hz = 440 * Math.pow(2, (midi - 69) / 12);
  const s0 = Math.round(start * SR);
  const n = Math.round(dur * SR);
  for (let i = 0; i < n && s0 + i < x.length; i++) {
    const t = i / SR;
    let v = 0;
    for (let h = 1; h <= 4; h++) v += Math.sin(2 * Math.PI * hz * h * t) / h;
    x[s0 + i] += amp * v * Math.exp(-t * 1.5) * Math.min(1, i / 50, (n - i) / 200);
  }
}

describe('창 나누기·잇기', () => {
  it('창 길이와 간격, 이어 붙인 길이', () => {
    const ws = windows(new Float32Array(SR * 5));
    expect(ws[0].length).toBe(N_SAMPLES);
    expect(ws.length).toBe(Math.ceil((SR * 5 + 3840) / HOP_SIZE));
    // 앞 3840샘플은 0(겹침의 절반)
    const a = new Float32Array(SR * 5).fill(1);
    expect(windows(a)[0][3839]).toBe(0);
    expect(windows(a)[0][3840]).toBe(1);
    const outs = ws.map(() => new Float32Array(172 * 88));
    expect(unwrap(outs, SR * 5).length / 88).toBe(Math.floor(((SR * 5) / HOP_SIZE) * 142));
  });
  it('프레임 → 초', () => {
    expect(frameToSec(0)).toBe(0);
    expect(frameToSec(86)).toBeCloseTo((86 * 256) / SR, 6);
    expect(frameToSec(172)).toBeCloseTo((172 * 256) / SR - 0.010326, 5);
  });
});

describe('MIDI 파일', () => {
  it('머리·템포·음표 이벤트', () => {
    const b = writeMidi([{ startSec: 0, endSec: 0.5, pitch: 60, amplitude: 0.5 }, { startSec: 0.5, endSec: 1, pitch: 64, amplitude: 1 }], 120);
    const s = new TextDecoder('latin1').decode(b);
    expect(s.startsWith('MThd')).toBe(true);
    expect(s.indexOf('MTrk')).toBe(14);
    // 템포 500000µs(120 BPM)
    expect(Array.from(b.subarray(b.indexOf(0x51) + 2, b.indexOf(0x51) + 5))).toEqual([0x07, 0xa1, 0x20]);
    // 첫 음: 노트온 60, 세기 64(0.5 × 127 반올림)
    const on = b.indexOf(0x90);
    expect(Array.from(b.subarray(on, on + 3))).toEqual([0x90, 60, 64]);
    expect(Array.from(b.subarray(b.length - 3))).toEqual([0xff, 0x2f, 0]);
  });
});

describe('실제 모델(nmp.onnx, onnxruntime-web Node)', () => {
  it('멜로디와 화음의 음높이·시작', async () => {
    const ort = await import('onnxruntime-web');
    ort.env.wasm.numThreads = 1;
    const sess = await ort.InferenceSession.create(readFileSync('src/lib/midi/model/nmp.onnx'), { executionProviders: ['wasm'] });
    const run = async (w: Float32Array): Promise<ModelOut> => {
      const r = await sess.run({ 'serving_default_input_2:0': new ort.Tensor('float32', w, [1, N_SAMPLES, 1]) });
      return { note: r['StatefulPartitionedCall:1'].data as Float32Array, onset: r['StatefulPartitionedCall:2'].data as Float32Array };
    };
    const x = new Float32Array(SR * 5);
    [60, 64, 67, 72].forEach((m, i) => tone(x, m, 0.25 + i * 0.5, 0.45));
    [60, 64, 67].forEach((m) => tone(x, m, 2.75, 1.2, 0.2));
    const t0 = performance.now();
    const notes = await transcribe(x, run);
    const ms = performance.now() - t0;
    console.info(`5초 → 음표 ${notes.length}개 ${ms.toFixed(0)}ms:`, notes.map((n) => `${noteName(n.pitch)}@${n.startSec.toFixed(2)}`).join(' '));
    const near = (pitch: number, start: number) => notes.some((n) => n.pitch === pitch && Math.abs(n.startSec - start) < 0.06);
    for (const [i, m] of [60, 64, 67, 72].entries()) expect(near(m, 0.25 + i * 0.5), `${noteName(m)}`).toBe(true);
    for (const m of [60, 64, 67]) expect(near(m, 2.75), `화음 ${noteName(m)}`).toBe(true);
    // 여분 음표는 진짜 음의 배음(옥타브·옥타브+5도·두 옥타브 위)에만 생긴다. 배음이 센 합성 음이라 원본 basic-pitch도 이런 유령 음을 낸다
    const truth = [60, 64, 67, 72];
    const extra = notes.filter((n) => !truth.includes(n.pitch) || !(near(n.pitch, 0.25 + truth.indexOf(n.pitch) * 0.5) || near(n.pitch, 2.75)));
    for (const e of extra) expect(truth.some((m) => [12, 19, 24].includes(e.pitch - m)), `${noteName(e.pitch)}@${e.startSec}`).toBe(true);
  }, 120000);
});
