/**
 * 음표 → 표준 MIDI 파일(SMF 형식 0, 한 트랙). 템포를 곡 BPM으로 적어 DAW에서 마디에 맞게 보이게 한다.
 * 분해능 480틱/4분음표. 세기 = 진폭 × 127(최소 1).
 */
import type { NoteEvent } from './basicpitch';

const PPQ = 480;

function vlq(n: number): number[] {
  const out = [n & 0x7f];
  n >>= 7;
  while (n > 0) {
    out.unshift((n & 0x7f) | 0x80);
    n >>= 7;
  }
  return out;
}

const str = (s: string) => Array.from(new TextEncoder().encode(s));
const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];

export function writeMidi(notes: NoteEvent[], bpm = 120, name = 'crate reader'): Uint8Array {
  const tick = (sec: number) => Math.max(0, Math.round((sec * bpm * PPQ) / 60));
  type Ev = { t: number; on: boolean; pitch: number; vel: number };
  const evs: Ev[] = [];
  for (const n of notes) {
    const a = tick(n.startSec);
    const b = Math.max(a + 1, tick(n.endSec));
    const vel = Math.max(1, Math.min(127, Math.round(n.amplitude * 127)));
    evs.push({ t: a, on: true, pitch: n.pitch, vel }, { t: b, on: false, pitch: n.pitch, vel: 0 });
  }
  // 같은 시각이면 끄기를 먼저(같은 음이 바로 다시 울릴 때 겹치지 않게)
  evs.sort((x, y) => x.t - y.t || Number(x.on) - Number(y.on));
  const tempo = Math.round(60_000_000 / bpm);
  const track: number[] = [
    0, 0xff, 0x03, ...vlq(str(name).length), ...str(name),
    0, 0xff, 0x51, 3, (tempo >> 16) & 255, (tempo >> 8) & 255, tempo & 255,
    0, 0xff, 0x58, 4, 4, 2, 24, 8,
  ];
  let last = 0;
  for (const e of evs) {
    track.push(...vlq(e.t - last), e.on ? 0x90 : 0x80, e.pitch & 0x7f, e.on ? e.vel : 64);
    last = e.t;
  }
  track.push(0, 0xff, 0x2f, 0);
  return Uint8Array.from([...str('MThd'), ...u32(6), 0, 0, 0, 1, (PPQ >> 8) & 255, PPQ & 255, ...str('MTrk'), ...u32(track.length), ...track]);
}
