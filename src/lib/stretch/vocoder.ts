/**
 * 피치·템포 변경: 위상 보코더(직접 구현, MIT). SoundTouch(LGPL)·Rubber Band(GPL)를 쓰지 않으려고 직접 만들었다.
 *
 * 시간 늘이기(길이 × α, 음높이 그대로)
 *   - STFT 4096점(44.1kHz에서 93ms), 합성 홉 Hs = 1024, 분석 홉 Ha = Hs / α
 *   - 위상 고정(Laroche & Dolson 1999, identity phase locking): 크기 스펙트럼 봉우리의 위상만 진행시키고,
 *     봉우리가 다스리는 주변 칸은 봉우리와 같은 만큼 돌린다 → 화음·음색이 덜 뭉개진다("물속 소리" 감소)
 *   - 타격음 보존: 스펙트럼 증가량이 갑자기 크면(킥·스네어) 그 프레임은 분석 위상을 그대로 써서 번지지 않게 한다
 *   - 스테레오: 위상 변화는 가운데(L+R)로 계산하고 좌우에 같은 만큼 적용 → 좌우 위상 차이(스테레오 이미지) 유지
 * 피치 변경(반음 s): 길이를 r = 2^(s/12)배로 늘린 뒤, r배 빠르게 읽어(카이저 sinc 보간) 원래 길이로.
 */
import { FFT } from '../audio/fft';

const N = 4096;
const HS = 1024;
const BINS = N / 2 + 1;

const WIN = (() => {
  const w = new Float64Array(N);
  for (let i = 0; i < N; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);
  return w;
})();

const princ = (a: number) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));

/** 스테레오 시간 늘이기. alpha > 1이면 길어진다(느려짐). 반환 길이 ≈ 입력 × alpha */
/** 채널은 1~2개 */
export function timeStretch(ch: Float32Array[], alpha: number, onProgress?: (f: number) => void): Float32Array[] {
  const C = ch.length;
  const n = ch[0].length;
  if (Math.abs(alpha - 1) < 1e-6) return ch.map((c) => c.slice());
  const ha = HS / alpha;
  const outLen = Math.round(n * alpha);
  const frames = Math.ceil((n + N) / ha);
  const out = ch.map(() => new Float64Array(outLen + 2 * N));
  const norm = new Float64Array(outLen + 2 * N);
  const fft = new FFT(N);
  const mre = new Float64Array(BINS);
  const mim = new Float64Array(BINS);
  const mag = new Float64Array(BINS);
  const prevMag = new Float64Array(BINS);
  const phase = new Float64Array(BINS); // 분석 위상(가운데)
  const prevPhase = new Float64Array(BINS);
  const synPhase = new Float64Array(BINS); // 합성 위상(가운데)
  const rot = new Float64Array(BINS); // 이번 프레임에 칸마다 돌릴 양(합성 − 분석)
  const peakOf = new Int32Array(BINS);
  const omega = Float64Array.from({ length: BINS }, (_, k) => (2 * Math.PI * k) / N);
  let fluxAvg = 0;
  const pad = N; // 앞에 N만큼 0(첫 샘플도 창 가운데를 지나게)

  // 채널 스펙트럼(0..N/2): 스테레오는 두 실수 신호를 복소수 하나에 담아 FFT 한 번으로(실수부 = L, 허수부 = R)
  const sre = ch.map(() => new Float64Array(BINS));
  const sim = ch.map(() => new Float64Array(BINS));
  const zr = new Float64Array(N);
  const zi = new Float64Array(N);
  for (let f = 0; f < frames; f++) {
    const start = Math.round(f * ha) - pad;
    const xL = ch[0];
    const xR = C > 1 ? ch[1] : undefined;
    for (let i = 0; i < N; i++) {
      const j = start + i;
      const inside = j >= 0 && j < n;
      zr[i] = inside ? xL[j] * WIN[i] : 0;
      zi[i] = inside && xR ? xR[j] * WIN[i] : 0;
    }
    fft.transform(zr, zi);
    for (let k = 0; k < BINS; k++) {
      const nk = (N - k) % N;
      if (xR) {
        // L = (Z_k + conj Z_{N−k}) / 2, R = (Z_k − conj Z_{N−k}) / 2i
        sre[0][k] = (zr[k] + zr[nk]) / 2;
        sim[0][k] = (zi[k] - zi[nk]) / 2;
        sre[1][k] = (zi[k] + zi[nk]) / 2;
        sim[1][k] = (zr[nk] - zr[k]) / 2;
      } else {
        sre[0][k] = zr[k];
        sim[0][k] = zi[k];
      }
    }
    // 가운데 = 채널 합(FFT는 선형이라 스펙트럼끼리 더하면 된다)
    let flux = 0;
    for (let k = 0; k < BINS; k++) {
      let a = 0,
        b = 0;
      for (let c = 0; c < C; c++) {
        a += sre[c][k];
        b += sim[c][k];
      }
      mre[k] = a;
      mim[k] = b;
      mag[k] = Math.sqrt(a * a + b * b);
      phase[k] = Math.atan2(b, a);
      const d = mag[k] - prevMag[k];
      if (d > 0) flux += d;
    }
    // 타격음: 증가량이 최근 평균의 3배를 넘으면
    const transient = f > 2 && flux > 3 * fluxAvg && flux > 1e-3;
    fluxAvg = 0.9 * fluxAvg + 0.1 * flux;

    if (f === 0 || transient) {
      for (let k = 0; k < BINS; k++) synPhase[k] = phase[k];
    } else {
      // 봉우리 찾기와 각 칸이 속한 봉우리
      const peaks: number[] = [];
      for (let k = 2; k < BINS - 2; k++) if (mag[k] > mag[k - 1] && mag[k] >= mag[k + 1] && mag[k] > mag[k - 2] && mag[k] >= mag[k + 2]) peaks.push(k);
      if (!peaks.length) peaks.push(1);
      let pi = 0;
      for (let k = 0; k < BINS; k++) {
        while (pi + 1 < peaks.length && Math.abs(peaks[pi + 1] - k) < Math.abs(peaks[pi] - k)) pi++;
        peakOf[k] = peaks[pi];
      }
      for (const p of peaks) {
        // 봉우리의 실제 주파수로 위상 진행
        const dev = princ(phase[p] - prevPhase[p] - omega[p] * ha);
        const inst = omega[p] + dev / ha;
        synPhase[p] = synPhase[p] + inst * HS;
      }
      for (let k = 0; k < BINS; k++) {
        const p = peakOf[k];
        if (p !== k) synPhase[k] = synPhase[p] + (phase[k] - phase[p]);
      }
    }
    for (let k = 0; k < BINS; k++) {
      rot[k] = synPhase[k] - phase[k];
      prevPhase[k] = phase[k];
      prevMag[k] = mag[k];
    }
    // 좌우에 같은 회전을 걸고, 역변환도 한 번에: Z = Y_L + i·Y_R → 실수부 = yL, 허수부 = yR
    for (let k = 0; k < BINS; k++) {
      const cs = Math.cos(rot[k]);
      const sn = Math.sin(rot[k]);
      for (let c = 0; c < C; c++) {
        const a = sre[c][k] * cs - sim[c][k] * sn;
        const b = sre[c][k] * sn + sim[c][k] * cs;
        sre[c][k] = a;
        sim[c][k] = b;
      }
    }
    // 직류·나이퀴스트 칸은 실수여야 한다(돌리면서 생긴 허수부가 두 채널을 한 FFT에 담을 때 다른 채널로 새지 않게)
    for (let c = 0; c < C; c++) {
      sim[c][0] = 0;
      sim[c][N / 2] = 0;
    }
    for (let k = 0; k < N; k++) {
      const m = k < BINS ? k : N - k;
      const sg = k < BINS ? 1 : -1; // 음의 주파수는 켤레
      const lr = sre[0][m],
        li = sg * sim[0][m];
      if (C > 1) {
        const rr = sre[1][m],
          ri = sg * sim[1][m];
        zr[k] = lr - ri;
        zi[k] = li + rr;
      } else {
        zr[k] = lr;
        zi[k] = li;
      }
    }
    fft.transform(zr, zi, true);
    const at = f * HS;
    for (let i = 0; i < N; i++) {
      out[0][at + i] += zr[i] * WIN[i];
      if (C > 1) out[1][at + i] += zi[i] * WIN[i];
      norm[at + i] += WIN[i] * WIN[i];
    }
    if (onProgress && f % 64 === 0) onProgress(f / frames);
  }
  // 앞의 패딩(입력 N샘플 = 출력 N·α샘플)을 떼고 창 제곱합으로 나눈다
  const skip = Math.round(pad * alpha);
  return out.map((o) => {
    const y = new Float32Array(outLen);
    for (let i = 0; i < outLen; i++) {
      const w = norm[skip + i];
      y[i] = w > 1e-6 ? o[skip + i] / w : 0;
    }
    return y;
  });
}

/** 카이저 윈도 sinc 보간으로 rate배 빠르게 읽는다(rate > 1이면 높아지고 짧아짐). 반 길이 12탭 */
export function resample(x: Float32Array, rate: number): Float32Array {
  const outLen = Math.floor(x.length / rate);
  const y = new Float32Array(outLen);
  const half = 12;
  const cutoff = Math.min(1, 1 / rate) * 0.97; // 빠르게 읽을 때는 접힘(에일리어싱)을 막으려고 대역을 줄인다
  const beta = 8;
  const i0 = (v: number) => {
    let s = 1,
      t = 1;
    for (let k = 1; k < 25; k++) {
      t *= (v / (2 * k)) ** 2;
      s += t;
    }
    return s;
  };
  const ib = i0(beta);
  const span = Math.ceil(half / cutoff);
  // 커널 표(분수 위치 512단계)
  const steps = 512;
  const table = new Float32Array((steps + 1) * (2 * span + 1));
  for (let s = 0; s <= steps; s++) {
    const frac = s / steps;
    for (let j = -span; j <= span; j++) {
      const d = j - frac;
      const u = d / span;
      const w = Math.abs(u) >= 1 ? 0 : i0(beta * Math.sqrt(1 - u * u)) / ib;
      const sinc = d === 0 ? 1 : Math.sin(Math.PI * cutoff * d) / (Math.PI * cutoff * d);
      table[s * (2 * span + 1) + j + span] = cutoff * sinc * w;
    }
  }
  for (let i = 0; i < outLen; i++) {
    const pos = i * rate;
    const base = Math.floor(pos);
    const s = Math.round((pos - base) * steps);
    const row = s * (2 * span + 1);
    let acc = 0;
    for (let j = -span; j <= span; j++) {
      const idx = base + j;
      if (idx >= 0 && idx < x.length) acc += x[idx] * table[row + j + span];
    }
    y[i] = acc;
  }
  return y;
}

export interface ShiftOptions {
  /** 반음(+ 높게) */
  semitones: number;
  /** 템포 배율(1.05 = 5% 빠르게) */
  tempo: number;
}

/** 피치(반음)와 템포(배율)를 따로 바꾼다 */
export function pitchTempo(ch: Float32Array[], o: ShiftOptions, onProgress?: (f: number) => void): Float32Array[] {
  const r = Math.pow(2, o.semitones / 12);
  const alpha = r / o.tempo;
  const st = timeStretch(ch, alpha, (f) => onProgress?.(f * 0.9));
  if (Math.abs(r - 1) < 1e-6) return st;
  const out = st.map((c) => resample(c, r));
  onProgress?.(1);
  return out;
}
