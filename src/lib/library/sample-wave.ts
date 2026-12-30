/**
 * 예시 라이브러리용 파형. 예시 곡은 음원이 없으므로 BPM·길이로 흔한 클럽 트랙 구성을 흉내 내 그린다.
 * 화면에는 반드시 "예시 파형"이라고 적는다. 실제 라이브러리에는 쓰지 않는다.
 */
import type { Waveform } from '../audio/waveform';
import type { Track } from './types';

// [길이 비율, 저음, 중음, 고음]
type Part = [number, number, number, number];
const INTRO: Part = [0.12, 0.72, 0.12, 0.3];
const GROOVE: Part = [0.16, 0.82, 0.42, 0.45];
const BREAK: Part = [0.1, 0.1, 0.55, 0.22];
const DROP: Part = [0.2, 0.99, 0.65, 0.68];
const OUTRO: Part = [0.12, 0.74, 0.16, 0.32];
const FORMS: Part[][] = [
  [INTRO, GROOVE, BREAK, DROP, BREAK, DROP, OUTRO],
  [INTRO, GROOVE, DROP, BREAK, DROP, OUTRO],
  [GROOVE, BREAK, DROP, GROOVE, BREAK, DROP, GROOVE, OUTRO],
  [INTRO, GROOVE, GROOVE, BREAK, DROP, DROP, OUTRO],
  [BREAK, GROOVE, DROP, GROOVE, BREAK, DROP, OUTRO],
];

const hash = (a: number, b: number) => {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 1, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
};

export function sampleWave(t: Track, cols = 1200): Waveform {
  const dur = t.durationSec ?? 360;
  let seed = 7;
  for (const ch of t.id + t.title) seed = Math.imul(seed, 31) + ch.charCodeAt(0);
  let bpm = t.bpm ?? 125;
  if (bpm < 90) bpm *= 2;
  if (bpm > 180) bpm /= 2;
  const beat = 60 / bpm;
  const first = t.beatgrid[0]?.startSec ?? 0.1;
  const phrase = beat * 32;
  // 구간 길이를 곡마다 조금씩 다르게 하고 8마디 단위에 맞춘다
  const form = FORMS[Math.floor(hash(seed, 800) * FORMS.length)];
  const weights = form.map(([r], i) => r * (0.5 + hash(seed, i + 900)));
  const sum = weights.reduce((a, b) => a + b, 0);
  let acc = 0;
  const ends = weights.map((x) => {
    acc += x / sum;
    return first + Math.round((acc * (dur - first)) / phrase) * phrase;
  });
  ends[ends.length - 1] = Infinity;

  const secPerCol = dur / cols;
  const fine = secPerCol < beat / 4;
  const low = new Uint8Array(cols);
  const mid = new Uint8Array(cols);
  const high = new Uint8Array(cols);
  const q = (v: number) => Math.round(255 * Math.max(0, Math.min(1, v)));
  for (let k = 0; k < cols; k++) {
    const sec = k * secPerCol;
    const i = ends.findIndex((e) => sec < e);
    const [, l, m, h] = form[i];
    const from = i ? ends[i - 1] : 0;
    const quiet = l < 0.2;
    // 브레이크는 다음 드롭까지 점점 차오른다
    const rise = quiet ? 0.5 + 0.7 * Math.min(1, (sec - from) / Math.max(1, ends[i] - from)) : 1;
    // 8마디마다 마지막 마디에서 킥이 빠진다
    const fill = !quiet && (sec - first) % phrase > phrase - beat * 2 ? 0.25 : 1;
    const edge = Math.min(1, sec / 0.4, (dur - sec) / 5);
    const b = (((sec - first) / beat) % 1 + 1) % 1;
    const kick = fine ? Math.exp(-b * 6) : 0.75;
    const hat = fine ? Math.exp(-(((b + 0.5) % 1) * 9)) : 0.5;
    const n = (s: number) => 0.8 + 0.4 * hash(seed + s, k);
    low[k] = q(l * fill * edge * n(1) * (quiet ? 0.8 : kick + (fine ? 0.18 : 0)));
    mid[k] = q(m * rise * edge * n(2) * (fine ? 0.55 + 0.45 * hash(seed + 5, Math.floor((sec - first) / (beat / 2))) : 0.85));
    high[k] = q(h * rise * edge * n(3) * hat);
  }
  return { cols, secPerCol, low, mid, high };
}
