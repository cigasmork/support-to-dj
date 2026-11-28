/**
 * STFT / 역STFT(제곱근 Hann 창, 홉 = N/4). 스펙트로그램을 입력·출력으로 쓰는 분리 모델
 * (Spleeter·Open-Unmix 계열은 4096점·홉 1024)용. 창을 분석·합성 양쪽에 걸고 겹친 창의 제곱합으로 나눠서
 * 아무것도 바꾸지 않으면 원래 신호가 그대로 되살아난다.
 */
import { FFT } from '../audio/fft';

export interface Spectrogram {
  n: number;
  hop: number;
  frames: number;
  /** 프레임 × (n/2+1) 실수부·허수부 */
  re: Float32Array;
  im: Float32Array;
}

function window(n: number): Float64Array {
  const w = new Float64Array(n);
  for (let i = 0; i < n; i++) w[i] = Math.sqrt(0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n));
  return w;
}

export function stft(x: Float32Array, n = 4096, hop = n / 4): Spectrogram {
  const bins = n / 2 + 1;
  // 앞뒤에 n/2씩 0을 덧대서 첫·마지막 샘플도 창 가운데를 지나게 한다
  const pad = n / 2;
  const frames = Math.floor((x.length + 2 * pad - n) / hop) + 1;
  const re = new Float32Array(frames * bins);
  const im = new Float32Array(frames * bins);
  const fft = new FFT(n);
  const w = window(n);
  const fr = new Float64Array(n);
  const fi = new Float64Array(n);
  for (let f = 0; f < frames; f++) {
    const s = f * hop - pad;
    for (let i = 0; i < n; i++) {
      const j = s + i;
      fr[i] = j >= 0 && j < x.length ? x[j] * w[i] : 0;
      fi[i] = 0;
    }
    fft.transform(fr, fi);
    for (let k = 0; k < bins; k++) {
      re[f * bins + k] = fr[k];
      im[f * bins + k] = fi[k];
    }
  }
  return { n, hop, frames, re, im };
}

export function istft(spec: Spectrogram, length: number): Float32Array {
  const { n, hop, frames, re, im } = spec;
  const bins = n / 2 + 1;
  const pad = n / 2;
  const out = new Float64Array(length + 2 * pad + n);
  const norm = new Float64Array(out.length);
  const fft = new FFT(n);
  const w = window(n);
  const fr = new Float64Array(n);
  const fi = new Float64Array(n);
  for (let f = 0; f < frames; f++) {
    for (let k = 0; k < bins; k++) {
      fr[k] = re[f * bins + k];
      fi[k] = im[f * bins + k];
    }
    // 실수 신호: 음의 주파수는 켤레
    for (let k = 1; k < n / 2; k++) {
      fr[n - k] = fr[k];
      fi[n - k] = -fi[k];
    }
    fft.transform(fr, fi, true);
    const s = f * hop;
    for (let i = 0; i < n; i++) {
      out[s + i] += fr[i] * w[i];
      norm[s + i] += w[i] * w[i];
    }
  }
  const y = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const nn = norm[i + pad];
    y[i] = nn > 1e-8 ? out[i + pad] / nn : 0;
  }
  return y;
}
