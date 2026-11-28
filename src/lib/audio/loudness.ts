/**
 * 음량 측정: ITU-R BS.1770-4 / EBU R128.
 * - 통합 음량(LUFS): K-가중 필터 → 400ms 블록(75% 겹침) → 절대 게이트 −70 LUFS, 상대 게이트 −10 LU
 * - 단기 음량(3초 창, 0.1초 간격)과 음량 범위(LRA, EBU Tech 3342: 절대 −70, 상대 −20 LU, 10~95 백분위)
 * - 트루 피크(dBTP): 4배 오버샘플링(48탭 폴리페이즈 보간). 큰 샘플 근처만 보간해서 빠르게.
 * 필터 계수는 샘플레이트마다 계산한다(BS.1770 표의 48kHz 계수와 같은 필터).
 */

export interface LoudnessResult {
  /** 통합 음량 LUFS. 너무 조용하면 -Infinity */
  integrated: number;
  /** 음량 범위 LU */
  lra: number;
  /** 단기 음량 최댓값 */
  shortTermMax: number;
  /** 0.5초 간격 단기 음량(그래프용) */
  shortTerm: number[];
  samplePeakDb: number;
  truePeakDb: number;
}

interface Biquad {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

/**
 * K-가중 1단(고역 쉘빙 +4dB)·2단(고역 통과 RLB). libebur128과 같은 설계라
 * 48kHz에서 BS.1770 표의 계수와 일치하고, 다른 샘플레이트에서도 같은 특성을 낸다.
 */
export function kWeighting(fs: number): [Biquad, Biquad] {
  let f0 = 1681.974450955533;
  const G = 3.999843853973347;
  let Q = 0.7071752369554196;
  let K = Math.tan((Math.PI * f0) / fs);
  const Vh = Math.pow(10, G / 20);
  const Vb = Math.pow(Vh, 0.4996667741545416);
  let a0 = 1 + K / Q + K * K;
  const shelf: Biquad = {
    b0: (Vh + (Vb * K) / Q + K * K) / a0,
    b1: (2 * (K * K - Vh)) / a0,
    b2: (Vh - (Vb * K) / Q + K * K) / a0,
    a1: (2 * (K * K - 1)) / a0,
    a2: (1 - K / Q + K * K) / a0,
  };
  f0 = 38.13547087602444;
  Q = 0.5003270373238773;
  K = Math.tan((Math.PI * f0) / fs);
  a0 = 1 + K / Q + K * K;
  const hp: Biquad = { b0: 1, b1: -2, b2: 1, a1: (2 * (K * K - 1)) / a0, a2: (1 - K / Q + K * K) / a0 };
  return [shelf, hp];
}

const LUFS = (ms: number) => (ms > 0 ? -0.691 + 10 * Math.log10(ms) : -Infinity);

/**
 * 채널마다 K-가중 필터를 걸고 100ms 구간마다 제곱합을 모은다.
 * 결과: hop[i] = 모든 채널의 (i번째 100ms 구간 제곱합)의 합 (채널 가중치 1, 스테레오·모노 기준)
 */
function hopEnergies(channels: Float32Array[], fs: number): { hops: Float64Array; hopLen: number } {
  const hopLen = Math.round(fs / 10);
  const n = channels[0]?.length ?? 0;
  const nh = Math.floor(n / hopLen);
  const hops = new Float64Array(nh);
  const [s, h] = kWeighting(fs);
  for (const x of channels) {
    let z1 = 0,
      z2 = 0,
      y1 = 0,
      y2 = 0; // 1단 상태
    let u1 = 0,
      u2 = 0,
      v1 = 0,
      v2 = 0; // 2단 상태
    for (let k = 0; k < nh; k++) {
      let acc = 0;
      const end = (k + 1) * hopLen;
      for (let i = k * hopLen; i < end; i++) {
        const xi = x[i];
        const y = s.b0 * xi + s.b1 * z1 + s.b2 * z2 - s.a1 * y1 - s.a2 * y2;
        z2 = z1;
        z1 = xi;
        y2 = y1;
        y1 = y;
        const v = h.b0 * y + h.b1 * u1 + h.b2 * u2 - h.a1 * v1 - h.a2 * v2;
        u2 = u1;
        u1 = y;
        v2 = v1;
        v1 = v;
        acc += v * v;
      }
      hops[k] += acc;
    }
  }
  return { hops, hopLen };
}

/** 창(hop 개수 w) 단위 평균 제곱(겹치며 1 hop씩 이동) */
function windows(hops: Float64Array, w: number, hopLen: number): Float64Array {
  const n = hops.length - w + 1;
  if (n <= 0) return new Float64Array(0);
  const out = new Float64Array(n);
  let sum = 0;
  for (let i = 0; i < w; i++) sum += hops[i];
  out[0] = sum / (w * hopLen);
  for (let i = 1; i < n; i++) {
    sum += hops[i + w - 1] - hops[i - 1];
    out[i] = Math.max(0, sum) / (w * hopLen);
  }
  return out;
}

function gatedIntegrated(ms: Float64Array, relGate: number): { value: number; meanPower: number; passed: number[] } {
  const abs: number[] = [];
  for (const m of ms) if (LUFS(m) > -70) abs.push(m);
  if (!abs.length) return { value: -Infinity, meanPower: 0, passed: [] };
  const mean1 = abs.reduce((a, b) => a + b, 0) / abs.length;
  const gate = LUFS(mean1) + relGate;
  const passed = abs.filter((m) => LUFS(m) > gate);
  const mean2 = passed.length ? passed.reduce((a, b) => a + b, 0) / passed.length : 0;
  return { value: LUFS(mean2), meanPower: mean2, passed };
}

function percentile(sorted: number[], p: number): number {
  if (!sorted.length) return NaN;
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

// ── 트루 피크 ──
const TP_PHASES = 4;
const TP_TAPS = 48;
const TP_FILTER = (() => {
  // 윈도 sinc(카이저 β=6), 위상마다 합이 1이 되도록
  const h = new Float64Array(TP_TAPS);
  const mid = (TP_TAPS - 1) / 2;
  const i0 = (x: number) => {
    let s = 1,
      t = 1;
    for (let k = 1; k < 30; k++) {
      t *= (x / (2 * k)) ** 2;
      s += t;
    }
    return s;
  };
  const beta = 6;
  for (let n = 0; n < TP_TAPS; n++) {
    const x = (n - mid) / TP_PHASES;
    const sinc = x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
    const r = (2 * n) / (TP_TAPS - 1) - 1;
    h[n] = sinc * (i0(beta * Math.sqrt(1 - r * r)) / i0(beta));
  }
  const phases: Float64Array[] = [];
  for (let p = 0; p < TP_PHASES; p++) {
    const ph = new Float64Array(TP_TAPS / TP_PHASES);
    let sum = 0;
    for (let k = 0; k < ph.length; k++) sum += ph[k] = h[p + k * TP_PHASES];
    for (let k = 0; k < ph.length; k++) ph[k] /= sum;
    phases.push(ph);
  }
  return phases;
})();

function truePeak(channels: Float32Array[], samplePeak: number): number {
  let peak = samplePeak;
  // 샘플 사이 피크는 큰 샘플 두 개 사이에서 생긴다. 샘플 피크보다 3dB 넘게 낮은 곳은 건너뛴다
  const thr = samplePeak * 0.708;
  const L = TP_TAPS / TP_PHASES; // 위상당 12탭
  // 필터 지연이 23.5(오버샘플 단위)라서, 입력 x[i+6-k]로 만든 4개 위상 출력은
  // x[i]와 x[i+1] 사이의 1/8, 3/8, 5/8, 7/8 지점에 해당한다
  const lead = L / 2;
  for (const x of channels) {
    const n = x.length;
    for (let i = lead - 1; i + lead < n; i++) {
      if (Math.abs(x[i]) < thr && Math.abs(x[i + 1]) < thr) continue;
      for (let r = 0; r < TP_PHASES; r++) {
        const ph = TP_FILTER[r];
        let y = 0;
        for (let k = 0; k < L; k++) y += ph[k] * x[i + lead - k];
        const a = Math.abs(y);
        if (a > peak) peak = a;
      }
    }
  }
  return peak;
}

const dB = (v: number) => (v > 0 ? 20 * Math.log10(v) : -Infinity);

export function measureLoudness(channels: Float32Array[], fs: number): LoudnessResult {
  const { hops, hopLen } = hopEnergies(channels, fs);
  // 통합 음량: 400ms 블록(hop 4개)
  const blocks = windows(hops, 4, hopLen);
  const integrated = gatedIntegrated(blocks, -10).value;
  // 단기 음량: 3초 창(hop 30개), 0.1초 간격
  const st = windows(hops, 30, hopLen);
  const stL = Array.from(st, LUFS);
  const lraGate = gatedIntegrated(st, -20);
  const lraVals = lraGate.passed.map(LUFS).sort((a, b) => a - b);
  const lra = lraVals.length ? percentile(lraVals, 0.95) - percentile(lraVals, 0.1) : 0;
  let samplePeak = 0;
  for (const x of channels) for (let i = 0; i < x.length; i++) {
    const a = Math.abs(x[i]);
    if (a > samplePeak) samplePeak = a;
  }
  const tp = truePeak(channels, samplePeak);
  const chart: number[] = [];
  for (let i = 0; i < stL.length; i += 5) chart.push(Number.isFinite(stL[i]) ? Math.round(stL[i] * 10) / 10 : -70);
  const finite = stL.filter(Number.isFinite);
  return {
    integrated,
    lra: Math.round(lra * 10) / 10,
    shortTermMax: finite.length ? Math.max(...finite) : -Infinity,
    shortTerm: chart,
    samplePeakDb: dB(samplePeak),
    truePeakDb: dB(tp),
  };
}
