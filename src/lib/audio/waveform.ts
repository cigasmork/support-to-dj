/**
 * 3밴드 개요 파형(DJ 앱 스타일): 저역(< 200Hz, 킥·베이스) / 중역 / 고역(> 3kHz, 하이햇·심벌).
 * 원래 샘플레이트 모노에 1차 필터를 걸고, 열마다 RMS를 0~255로(세 밴드 공통 척도).
 */

export interface Waveform {
  cols: number;
  secPerCol: number;
  low: Uint8Array;
  mid: Uint8Array;
  high: Uint8Array;
}

export function waveform3(mono: Float32Array, fs: number, cols = 1200): Waveform {
  const n = mono.length;
  const per = Math.max(1, Math.floor(n / cols));
  const c = Math.min(cols, Math.floor(n / per));
  const aL = 1 - Math.exp((-2 * Math.PI * 200) / fs);
  const aH = 1 - Math.exp((-2 * Math.PI * 3000) / fs);
  const sl = new Float64Array(c);
  const sm = new Float64Array(c);
  const sh = new Float64Array(c);
  let lp = 0;
  let lp3 = 0;
  for (let i = 0; i < c * per; i++) {
    const x = mono[i];
    lp += aL * (x - lp);
    lp3 += aH * (x - lp3);
    const hi = x - lp3;
    const mid = lp3 - lp;
    const k = Math.floor(i / per);
    sl[k] += lp * lp;
    sm[k] += mid * mid;
    sh[k] += hi * hi;
  }
  let max = 0;
  for (let k = 0; k < c; k++) {
    sl[k] = Math.sqrt(sl[k] / per);
    sm[k] = Math.sqrt(sm[k] / per);
    sh[k] = Math.sqrt(sh[k] / per);
    max = Math.max(max, sl[k], sm[k], sh[k]);
  }
  const q = (v: number) => Math.round(255 * Math.min(1, v / (max || 1)));
  return {
    cols: c,
    secPerCol: per / fs,
    low: Uint8Array.from(sl, q),
    mid: Uint8Array.from(sm, q),
    high: Uint8Array.from(sh, q),
  };
}
