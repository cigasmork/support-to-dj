/**
 * FLAC 인코더(무손실). 형식은 RFC 9639 기준.
 * 블록마다 채널 배치(독립 / L-S / S-R / M-S)를 고르고, 채널마다 CONSTANT / VERBATIM / FIXED / LPC 중 가장 작은 서브프레임을 쓴다.
 */
import { BitWriter } from './bits';
import { crc16, crc8, Md5, md5UpdateSamples } from './checksum';
import { BLOCK, packBlocks, packStreamInfo, tagBlocks, DEFAULT_PADDING, type StreamInfo } from './metadata';
import { AudioFileError, type AudioTags, type Pcm, type Picture } from './types';

export type Level = 'fast' | 'normal' | 'max';

export interface EncodeOptions {
  level?: Level;
  blockSize?: number;
  padding?: number;
  vendor?: string;
  onProgress?: (doneSamples: number, totalSamples: number) => void;
}

interface LevelCfg {
  maxLpc: number;
  maxPo: number;
  exhaustive: boolean;
}

const LEVELS: Record<Level, LevelCfg> = {
  fast: { maxLpc: 0, maxPo: 4, exhaustive: false },
  normal: { maxLpc: 8, maxPo: 6, exhaustive: false },
  max: { maxLpc: 12, maxPo: 8, exhaustive: true },
};

export const VENDOR = 'support-to-dj flac 0.1';

// ---------- Rice 부호화 계획 ----------

interface RicePlan {
  po: number;
  params: number[];
  method: 0 | 1;
  bits: number;
}

function riceParam(sum: number, count: number): number {
  if (count === 0 || sum <= count) return 0;
  return Math.min(30, Math.max(0, Math.floor(Math.log2(sum / count))));
}

function partitionCost(sum: number, count: number, k: number): number {
  return count * (k + 1) + Math.floor(sum / 2 ** k);
}

/** 잔차(블록 앞쪽 order개 제외)를 파티션으로 나눠 Rice 파라미터를 고른다. 비트 수는 추정치. */
function planRice(r: Int32Array, blockN: number, order: number, maxPo: number): RicePlan {
  let P = 0;
  while (P < maxPo && blockN % (1 << (P + 1)) === 0 && blockN >> (P + 1) > order) P++;

  // 가장 잘게 나눈 단계의 합계
  const parts = 1 << P;
  const per = blockN >> P;
  let sums = new Float64Array(parts);
  let counts = new Int32Array(parts);
  let idx = 0;
  for (let p = 0; p < parts; p++) {
    const cnt = p === 0 ? per - order : per;
    let s = 0;
    for (let i = 0; i < cnt; i++, idx++) {
      const v = r[idx];
      s += v >= 0 ? v * 2 : -v * 2 - 1;
    }
    sums[p] = s;
    counts[p] = cnt;
  }

  let best: RicePlan | undefined;
  for (let po = P; po >= 0; po--) {
    const n = 1 << po;
    if (po < P) {
      const ns = new Float64Array(n);
      const nc = new Int32Array(n);
      for (let i = 0; i < n; i++) {
        ns[i] = sums[2 * i] + sums[2 * i + 1];
        nc[i] = counts[2 * i] + counts[2 * i + 1];
      }
      sums = ns;
      counts = nc;
    }
    const params: number[] = new Array(n);
    let body = 0;
    let wide = false;
    for (let i = 0; i < n; i++) {
      const k = riceParam(sums[i], counts[i]);
      params[i] = k;
      if (k > 14) wide = true;
      body += partitionCost(sums[i], counts[i], k);
    }
    const bits = 6 + n * (wide ? 5 : 4) + body;
    if (!best || bits < best.bits) best = { po, params, method: wide ? 1 : 0, bits };
  }
  return best!;
}

function writeResidual(w: BitWriter, r: Int32Array, blockN: number, order: number, plan: RicePlan): void {
  w.write(plan.method, 2);
  w.write(plan.po, 4);
  const per = blockN >> plan.po;
  const pbits = plan.method ? 5 : 4;
  let idx = 0;
  for (let p = 0; p < 1 << plan.po; p++) {
    const k = plan.params[p];
    w.write(k, pbits);
    const cnt = p === 0 ? per - order : per;
    for (let i = 0; i < cnt; i++, idx++) w.writeRice(r[idx], k);
  }
}

// ---------- 서브프레임 ----------

type Plan =
  | { kind: 'constant'; value: number; bits: number }
  | { kind: 'verbatim'; x: Int32Array; bits: number }
  | { kind: 'fixed'; order: number; x: Int32Array; r: Int32Array; rice: RicePlan; bits: number }
  | { kind: 'lpc'; order: number; x: Int32Array; r: Int32Array; rice: RicePlan; precision: number; shift: number; coefs: Int32Array; bits: number };

interface SubframePlan {
  plan: Plan;
  wasted: number;
  ebps: number;
}

function fixedResidual(x: Int32Array, order: number): Int32Array {
  const n = x.length;
  const r = new Int32Array(n - order);
  switch (order) {
    case 0:
      r.set(x);
      break;
    case 1:
      for (let i = 1; i < n; i++) r[i - 1] = x[i] - x[i - 1];
      break;
    case 2:
      for (let i = 2; i < n; i++) r[i - 2] = x[i] - 2 * x[i - 1] + x[i - 2];
      break;
    case 3:
      for (let i = 3; i < n; i++) r[i - 3] = x[i] - 3 * x[i - 1] + 3 * x[i - 2] - x[i - 3];
      break;
    default:
      for (let i = 4; i < n; i++) r[i - 4] = x[i] - 4 * x[i - 1] + 6 * x[i - 2] - 4 * x[i - 3] + x[i - 4];
  }
  return r;
}

/** 블록 크기별 LPC 계수 정밀도(비트). libFLAC 기본값과 같은 규칙. */
function qlpPrecision(n: number): number {
  if (n <= 192) return 7;
  if (n <= 384) return 8;
  if (n <= 576) return 9;
  if (n <= 1152) return 10;
  if (n <= 2304) return 11;
  if (n <= 4608) return 12;
  return 13;
}

const windowCache = new Map<number, Float64Array>();
/** Tukey(0.5) 창 */
function tukey(n: number): Float64Array {
  let w = windowCache.get(n);
  if (w) return w;
  w = new Float64Array(n);
  const p = 0.5;
  const np = Math.floor((p / 2) * n);
  for (let i = 0; i < n; i++) {
    if (np > 0 && i < np) w[i] = 0.5 - 0.5 * Math.cos((Math.PI * i) / np);
    else if (np > 0 && i > n - np - 1) w[i] = 0.5 - 0.5 * Math.cos((Math.PI * (n - 1 - i)) / np);
    else w[i] = 1;
  }
  windowCache.set(n, w);
  return w;
}

/** 자기상관 → Levinson-Durbin. 차수 1..maxOrder의 계수와 예측 오차. */
function lpcCoefficients(x: Int32Array, maxOrder: number): { coefs: Float64Array[]; errors: number[] } {
  const n = x.length;
  const w = tukey(n);
  const wx = new Float64Array(n);
  for (let i = 0; i < n; i++) wx[i] = x[i] * w[i];
  const R = new Float64Array(maxOrder + 1);
  for (let l = 0; l <= maxOrder; l++) {
    let s = 0;
    for (let i = l; i < n; i++) s += wx[i] * wx[i - l];
    R[l] = s;
  }
  const coefs: Float64Array[] = [];
  const errors: number[] = [];
  if (R[0] <= 0) return { coefs, errors };
  R[0] *= 1 + 1e-10; // 수치 안정용 아주 작은 보정
  let a = new Float64Array(0);
  let E = R[0];
  for (let m = 1; m <= maxOrder; m++) {
    let acc = R[m];
    for (let j = 1; j < m; j++) acc -= a[j - 1] * R[m - j];
    const k = acc / E;
    const na = new Float64Array(m);
    for (let j = 1; j < m; j++) na[j - 1] = a[j - 1] - k * a[m - j - 1];
    na[m - 1] = k;
    a = na;
    E *= 1 - k * k;
    if (!(E > 0) || !Number.isFinite(E)) break;
    coefs.push(a);
    errors.push(E);
  }
  return { coefs, errors };
}

function quantize(a: Float64Array, precision: number): { q: Int32Array; shift: number } | undefined {
  let cmax = 0;
  for (const c of a) cmax = Math.max(cmax, Math.abs(c));
  if (!(cmax > 0) || !Number.isFinite(cmax)) return undefined;
  const e = Math.floor(Math.log2(cmax)) + 1;
  const shift = Math.max(0, Math.min(15, precision - 1 - e));
  const qmax = 2 ** (precision - 1) - 1;
  const qmin = -(2 ** (precision - 1));
  const q = new Int32Array(a.length);
  let err = 0;
  for (let j = 0; j < a.length; j++) {
    const v = a[j] * 2 ** shift + err;
    let r = Math.round(v);
    if (r > qmax) r = qmax;
    else if (r < qmin) r = qmin;
    err = v - r;
    q[j] = r;
  }
  return { q, shift };
}

const RES_LIMIT = 2 ** 30;

function lpcResidual(x: Int32Array, q: Int32Array, shift: number): Int32Array | undefined {
  const order = q.length;
  const n = x.length;
  const r = new Int32Array(n - order);
  const div = 2 ** shift;
  for (let i = order; i < n; i++) {
    let s = 0;
    for (let j = 0; j < order; j++) s += q[j] * x[i - 1 - j];
    const v = x[i] - Math.floor(s / div);
    if (v >= RES_LIMIT || v <= -RES_LIMIT) return undefined;
    r[i - order] = v;
  }
  return r;
}

function planSubframe(x: Int32Array, bps: number, cfg: LevelCfg): SubframePlan {
  const n = x.length;
  let same = true;
  for (let i = 1; i < n && same; i++) same = x[i] === x[0];
  if (same) return { plan: { kind: 'constant', value: x[0], bits: 8 + bps }, wasted: 0, ebps: bps };

  // 하위 비트가 늘 0이면("wasted bits") 잘라내고 기록한다.
  let or = 0;
  for (let i = 0; i < n; i++) or |= x[i];
  let wasted = 0;
  while (wasted < bps - 1 && ((or >> wasted) & 1) === 0) wasted++;
  let xs = x;
  if (wasted) {
    xs = new Int32Array(n);
    for (let i = 0; i < n; i++) xs[i] = x[i] >> wasted;
  }
  const ebps = bps - wasted;
  const head = 8 + wasted;

  let best: Plan = { kind: 'verbatim', x: xs, bits: head + n * ebps };

  for (let order = 0; order <= Math.min(4, n - 1); order++) {
    const r = fixedResidual(xs, order);
    const rice = planRice(r, n, order, cfg.maxPo);
    const bits = head + order * ebps + rice.bits;
    if (bits < best.bits) best = { kind: 'fixed', order, x: xs, r, rice, bits };
  }

  if (cfg.maxLpc > 0 && n > cfg.maxLpc * 2) {
    const { coefs, errors } = lpcCoefficients(xs, cfg.maxLpc);
    const precision = qlpPrecision(n);
    let orders: number[];
    if (cfg.exhaustive) {
      orders = coefs.map((_, i) => i + 1);
    } else {
      // 예측 오차로 기대 비트를 추정해 가장 나은 차수 하나만 실제로 계산한다(libFLAC과 같은 방식).
      let bestOrder = 0;
      let bestEst = Infinity;
      errors.forEach((E, i) => {
        const m = i + 1;
        const bpsRes = E > 0 ? Math.max(0, 0.5 * Math.log2((0.5 * E) / n)) : 0;
        const est = bpsRes * (n - m) + m * (precision + ebps);
        if (est < bestEst) {
          bestEst = est;
          bestOrder = m;
        }
      });
      orders = bestOrder ? [bestOrder] : [];
    }
    for (const order of orders) {
      const qz = quantize(coefs[order - 1], precision);
      if (!qz) continue;
      const r = lpcResidual(xs, qz.q, qz.shift);
      if (!r) continue;
      const rice = planRice(r, n, order, cfg.maxPo);
      const bits = head + order * ebps + 4 + 5 + order * precision + rice.bits;
      if (bits < best.bits) best = { kind: 'lpc', order, x: xs, r, rice, precision, shift: qz.shift, coefs: qz.q, bits };
    }
  }
  return { plan: best, wasted, ebps };
}

function writeSubframe(w: BitWriter, sp: SubframePlan, n: number): void {
  const { plan, wasted, ebps } = sp;
  w.write(0, 1);
  const type = plan.kind === 'constant' ? 0 : plan.kind === 'verbatim' ? 1 : plan.kind === 'fixed' ? 8 + plan.order : 32 + plan.order - 1;
  w.write(type, 6);
  if (wasted) {
    w.write(1, 1);
    w.writeUnary(wasted - 1);
  } else {
    w.write(0, 1);
  }
  switch (plan.kind) {
    case 'constant':
      w.writeSigned(plan.value, ebps);
      return;
    case 'verbatim':
      for (let i = 0; i < n; i++) w.writeSigned(plan.x[i], ebps);
      return;
    case 'fixed':
      for (let i = 0; i < plan.order; i++) w.writeSigned(plan.x[i], ebps);
      writeResidual(w, plan.r, n, plan.order, plan.rice);
      return;
    case 'lpc':
      for (let i = 0; i < plan.order; i++) w.writeSigned(plan.x[i], ebps);
      w.write(plan.precision - 1, 4);
      w.writeSigned(plan.shift, 5);
      for (let j = 0; j < plan.order; j++) w.writeSigned(plan.coefs[j], plan.precision);
      writeResidual(w, plan.r, n, plan.order, plan.rice);
  }
}

// ---------- 프레임 ----------

const BS_CODES: Record<number, number> = { 192: 1, 576: 2, 1152: 3, 2304: 4, 4608: 5, 256: 8, 512: 9, 1024: 10, 2048: 11, 4096: 12, 8192: 13, 16384: 14, 32768: 15 };
const SR_CODES: Record<number, number> = { 88200: 1, 176400: 2, 192000: 3, 8000: 4, 16000: 5, 22050: 6, 24000: 7, 32000: 8, 44100: 9, 48000: 10, 96000: 11 };
const BPS_CODES: Record<number, number> = { 8: 1, 12: 2, 16: 4, 20: 5, 24: 6, 32: 7 };

function writeUtf8Number(w: BitWriter, v: number): void {
  if (v < 0x80) {
    w.write(v, 8);
    return;
  }
  let len = v < 0x800 ? 2 : v < 0x10000 ? 3 : v < 0x200000 ? 4 : v < 0x4000000 ? 5 : 6;
  const lead = (0xff00 >> len) & 0xff;
  w.write(lead | Math.floor(v / 2 ** (6 * (len - 1))), 8);
  while (--len > 0) w.write(0x80 | (Math.floor(v / 2 ** (6 * (len - 1))) & 0x3f), 8);
}

/** 대충의 비용: 2차 차분 절댓값 합. 채널 배치를 고를 때만 쓴다. */
function roughCost(x: Int32Array): number {
  let s = 0;
  for (let i = 2; i < x.length; i++) s += Math.abs(x[i] - 2 * x[i - 1] + x[i - 2]);
  return s;
}

function encodeFrame(
  w: BitWriter,
  chans: Int32Array[],
  n: number,
  frameNo: number,
  sampleRate: number,
  bps: number,
  cfg: LevelCfg,
): Uint8Array {
  const nch = chans.length;
  let assignment = nch - 1;
  let subs: SubframePlan[];

  if (nch === 2) {
    const [L, R] = chans;
    const S = new Int32Array(n);
    const M = new Int32Array(n);
    for (let i = 0; i < n; i++) {
      S[i] = L[i] - R[i];
      M[i] = (L[i] + R[i]) >> 1;
    }
    const cl = roughCost(L);
    const cr = roughCost(R);
    const cs = roughCost(S);
    const cm = roughCost(M);
    const options: [number, number, Int32Array, Int32Array][] = [
      [1, cl + cr, L, R],
      [8, cl + cs, L, S],
      [9, cs + cr, S, R],
      [10, cm + cs, M, S],
    ];
    options.sort((a, b) => a[1] - b[1]);
    const [code, , a, b] = options[0];
    assignment = code;
    const bpsA = code === 9 ? bps + 1 : bps;
    const bpsB = code === 8 || code === 10 ? bps + 1 : bps;
    subs = [planSubframe(a, bpsA, cfg), planSubframe(b, bpsB, cfg)];
  } else {
    subs = chans.map((c) => planSubframe(c, bps, cfg));
  }

  // 헤더
  w.write(0x3ffe, 14);
  w.write(0, 1);
  w.write(0, 1); // 고정 블록 크기
  const bsCode = BS_CODES[n] ?? (n <= 256 ? 6 : 7);
  w.write(bsCode, 4);
  let srCode = SR_CODES[sampleRate];
  if (srCode === undefined) {
    if (sampleRate % 1000 === 0 && sampleRate / 1000 <= 255) srCode = 12;
    else if (sampleRate <= 65535) srCode = 13;
    else if (sampleRate % 10 === 0 && sampleRate / 10 <= 65535) srCode = 14;
    else srCode = 0;
  }
  w.write(srCode, 4);
  w.write(assignment, 4);
  w.write(BPS_CODES[bps] ?? 0, 3);
  w.write(0, 1);
  writeUtf8Number(w, frameNo);
  if (bsCode === 6) w.write(n - 1, 8);
  else if (bsCode === 7) w.write(n - 1, 16);
  if (srCode === 12) w.write(sampleRate / 1000, 8);
  else if (srCode === 13) w.write(sampleRate, 16);
  else if (srCode === 14) w.write(sampleRate / 10, 16);
  w.write(crc8(w.bytes()), 8);

  for (const s of subs) writeSubframe(w, s, n);
  w.align();
  w.write(crc16(w.bytes()), 16);
  return w.bytes().slice();
}

export interface EncodeResult {
  bytes: Uint8Array;
  streamInfo: StreamInfo;
}

export function encodeFlac(pcm: Pcm, tags: AudioTags, picture: Picture | undefined, opts: EncodeOptions = {}): EncodeResult {
  const { sampleRate, bitsPerSample: bps, channels } = pcm;
  const nch = channels.length;
  if (nch < 1 || nch > 8) throw new AudioFileError(`채널 수 ${nch}는 FLAC으로 만들 수 없습니다(1~8).`);
  if (bps < 4 || bps > 24) throw new AudioFileError(`${bps}비트는 지원하지 않습니다(4~24비트).`);
  if (sampleRate < 1 || sampleRate > 655350) throw new AudioFileError('샘플레이트가 올바르지 않습니다.');
  const total = channels[0].length;
  if (channels.some((c) => c.length !== total)) throw new AudioFileError('채널 길이가 서로 다릅니다.');

  const cfg = LEVELS[opts.level ?? 'normal'];
  const blockSize = opts.blockSize ?? 4096;
  const md5 = new Md5();
  md5UpdateSamples(md5, channels, 0, total, bps);

  const frames: Uint8Array[] = [];
  let minFrame = Infinity;
  let maxFrame = 0;
  let frameBytes = 0;
  const w = new BitWriter(1 << 17);
  for (let start = 0, fn = 0; start < total; start += blockSize, fn++) {
    const n = Math.min(blockSize, total - start);
    const views = channels.map((c) => c.subarray(start, start + n));
    w.reset();
    const f = encodeFrame(w, views, n, fn, sampleRate, bps, cfg);
    frames.push(f);
    frameBytes += f.length;
    minFrame = Math.min(minFrame, f.length);
    maxFrame = Math.max(maxFrame, f.length);
    if (opts.onProgress && fn % 32 === 0) opts.onProgress(start + n, total);
  }
  opts.onProgress?.(total, total);

  const streamInfo: StreamInfo = {
    minBlockSize: blockSize,
    maxBlockSize: blockSize,
    minFrameSize: frames.length ? minFrame : 0,
    maxFrameSize: maxFrame,
    sampleRate,
    channels: nch,
    bitsPerSample: bps,
    totalSamples: total,
    md5: md5.digest(),
  };
  const head = packBlocks([
    { type: BLOCK.STREAMINFO, data: packStreamInfo(streamInfo) },
    ...tagBlocks(opts.vendor ?? VENDOR, tags, picture, opts.padding ?? DEFAULT_PADDING),
  ]);
  const out = new Uint8Array(head.length + frameBytes);
  out.set(head);
  let o = head.length;
  for (const f of frames) {
    out.set(f, o);
    o += f.length;
  }
  return { bytes: out, streamInfo };
}
