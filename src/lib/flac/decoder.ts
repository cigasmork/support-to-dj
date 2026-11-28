/**
 * FLAC 디코더. 변환 결과를 검증하는 데 쓰고, 표준 FLAC(libFLAC 등)도 읽는다.
 * 프레임마다 CRC-8/CRC-16을 확인하고, 끝에 원본 샘플의 MD5를 STREAMINFO와 비교한다.
 */
import { BitReader } from './bits';
import { crc16, crc8, Md5, md5UpdateSamples, toHex } from './checksum';
import { readFlacMetadata, type FlacMetadata } from './metadata';
import { AudioFileError, type Pcm } from './types';

const BPS_TABLE = [0, 8, 12, 0, 16, 20, 24, 32];

export interface DecodeResult {
  pcm: Pcm;
  meta: FlacMetadata;
  /** STREAMINFO의 MD5와 같은가. 파일에 MD5가 없으면(전부 0) null */
  md5Ok: boolean | null;
  md5: string;
  frames: number;
}

function readResidual(r: BitReader, out: Int32Array, blockN: number, order: number): void {
  const method = r.read(2);
  if (method > 1) throw new AudioFileError('지원하지 않는 잔차 부호화 방식입니다.');
  const po = r.read(4);
  const pbits = method ? 5 : 4;
  const escape = method ? 31 : 15;
  const per = blockN >> po;
  let idx = order;
  for (let p = 0; p < 1 << po; p++) {
    const cnt = p === 0 ? per - order : per;
    if (cnt < 0) throw new AudioFileError('잘못된 파티션 크기입니다.');
    const k = r.read(pbits);
    if (k === escape) {
      const nb = r.read(5);
      for (let i = 0; i < cnt; i++) out[idx++] = nb ? r.readSigned(nb) : 0;
    } else {
      for (let i = 0; i < cnt; i++) out[idx++] = r.readRice(k);
    }
  }
}

function readSubframe(r: BitReader, n: number, bps: number): Int32Array {
  if (r.read(1) !== 0) throw new AudioFileError('서브프레임 패딩 비트가 0이 아닙니다.');
  const type = r.read(6);
  const wasted = r.read(1) ? r.readUnary() + 1 : 0;
  const ebps = bps - wasted;
  const x = new Int32Array(n);

  if (type === 0) {
    x.fill(r.readSigned(ebps));
  } else if (type === 1) {
    for (let i = 0; i < n; i++) x[i] = r.readSigned(ebps);
  } else if (type >= 8 && type <= 12) {
    const order = type - 8;
    for (let i = 0; i < order; i++) x[i] = r.readSigned(ebps);
    readResidual(r, x, n, order); // 잔차를 x[order..]에 먼저 넣고 아래에서 복원
    switch (order) {
      case 1:
        for (let i = 1; i < n; i++) x[i] += x[i - 1];
        break;
      case 2:
        for (let i = 2; i < n; i++) x[i] += 2 * x[i - 1] - x[i - 2];
        break;
      case 3:
        for (let i = 3; i < n; i++) x[i] += 3 * x[i - 1] - 3 * x[i - 2] + x[i - 3];
        break;
      case 4:
        for (let i = 4; i < n; i++) x[i] += 4 * x[i - 1] - 6 * x[i - 2] + 4 * x[i - 3] - x[i - 4];
        break;
    }
  } else if (type >= 32) {
    const order = type - 31;
    for (let i = 0; i < order; i++) x[i] = r.readSigned(ebps);
    const precision = r.read(4) + 1;
    if (precision === 16) throw new AudioFileError('잘못된 LPC 정밀도입니다.');
    const shift = r.readSigned(5);
    if (shift < 0) throw new AudioFileError('음수 LPC shift는 허용되지 않습니다.');
    const q = new Int32Array(order);
    for (let j = 0; j < order; j++) q[j] = r.readSigned(precision);
    readResidual(r, x, n, order);
    const div = 2 ** shift;
    for (let i = order; i < n; i++) {
      let s = 0;
      for (let j = 0; j < order; j++) s += q[j] * x[i - 1 - j];
      x[i] += Math.floor(s / div);
    }
  } else {
    throw new AudioFileError(`알 수 없는 서브프레임 종류(${type})입니다.`);
  }
  if (wasted) for (let i = 0; i < n; i++) x[i] *= 2 ** wasted;
  return x;
}

export function decodeFlac(bytes: Uint8Array): DecodeResult {
  const meta = readFlacMetadata(bytes);
  const si = meta.streamInfo;
  const nch = si.channels;
  let cap = si.totalSamples || si.sampleRate * 60;
  let out = Array.from({ length: nch }, () => new Int32Array(cap));
  let pos = 0;
  let frames = 0;
  const r = new BitReader(bytes, meta.audioOffset);

  while (r.bytePos + 2 < bytes.length) {
    const frameStart = r.bytePos;
    if (r.read(14) !== 0x3ffe) {
      // 끝에 붙은 ID3v1 같은 꼬리 데이터면 멈춘다.
      if (si.totalSamples && pos >= si.totalSamples) break;
      throw new AudioFileError(`프레임 동기 신호가 없습니다(${frameStart}바이트).`);
    }
    r.read(1);
    r.read(1); // 블록 방식(고정/가변): 프레임 헤더에 블록 크기가 있어서 둘 다 같은 방법으로 읽힌다
    const bsCode = r.read(4);
    const srCode = r.read(4);
    const chCode = r.read(4);
    const bpsCode = r.read(3);
    r.read(1);
    // UTF-8 형식 번호(프레임 번호 또는 샘플 번호)는 읽기만 한다
    const first = r.read(8);
    let extra = 0;
    for (let m = 0x80; first & m && m > 1; m >>= 1) extra++;
    for (let i = 1; i < extra; i++) r.read(8);

    let n: number;
    if (bsCode === 1) n = 192;
    else if (bsCode >= 2 && bsCode <= 5) n = 576 << (bsCode - 2);
    else if (bsCode === 6) n = r.read(8) + 1;
    else if (bsCode === 7) n = r.read(16) + 1;
    else if (bsCode >= 8) n = 256 << (bsCode - 8);
    else throw new AudioFileError('잘못된 블록 크기 코드입니다.');
    if (srCode === 12) r.read(8);
    else if (srCode === 13 || srCode === 14) r.read(16);
    // 샘플레이트는 STREAMINFO 값을 쓴다(프레임마다 바뀌지 않는다고 본다).
    const headerEnd = r.bytePos;
    if (r.read(8) !== crc8(bytes, frameStart, headerEnd)) throw new AudioFileError(`프레임 헤더 CRC가 맞지 않습니다(프레임 ${frames}).`);

    const bps = bpsCode === 0 ? si.bitsPerSample : BPS_TABLE[bpsCode];
    if (!bps) throw new AudioFileError('잘못된 샘플 크기 코드입니다.');
    const fch = chCode < 8 ? chCode + 1 : 2;
    if (fch !== nch) throw new AudioFileError('프레임의 채널 수가 STREAMINFO와 다릅니다.');

    const subs: Int32Array[] = [];
    for (let c = 0; c < fch; c++) {
      const side = (chCode === 8 && c === 1) || (chCode === 9 && c === 0) || (chCode === 10 && c === 1);
      subs.push(readSubframe(r, n, bps + (side ? 1 : 0)));
    }
    r.alignToByte();
    const frameEnd = r.bytePos;
    if (r.read(16) !== crc16(bytes, frameStart, frameEnd)) throw new AudioFileError(`프레임 CRC가 맞지 않습니다(프레임 ${frames}).`);

    if (chCode === 8) {
      const [L, S] = subs;
      for (let i = 0; i < n; i++) S[i] = L[i] - S[i];
    } else if (chCode === 9) {
      const [S, R] = subs;
      for (let i = 0; i < n; i++) S[i] = S[i] + R[i];
    } else if (chCode === 10) {
      const [M, S] = subs;
      for (let i = 0; i < n; i++) {
        const m = M[i] * 2 + (S[i] & 1);
        M[i] = (m + S[i]) >> 1;
        S[i] = (m - S[i]) >> 1;
      }
    }

    if (pos + n > cap) {
      cap = Math.max(cap * 2, pos + n);
      out = out.map((c) => {
        const g = new Int32Array(cap);
        g.set(c.subarray(0, pos));
        return g;
      });
    }
    for (let c = 0; c < nch; c++) out[c].set(subs[c], pos);
    pos += n;
    frames++;
  }

  const channels = out.map((c) => c.subarray(0, pos));
  const md5 = new Md5();
  md5UpdateSamples(md5, channels, 0, pos, si.bitsPerSample);
  const digest = md5.digest();
  const hasMd5 = si.md5.some((b) => b !== 0);
  return {
    pcm: { sampleRate: si.sampleRate, bitsPerSample: si.bitsPerSample, channels },
    meta,
    md5Ok: hasMd5 ? toHex(digest) === toHex(si.md5) : null,
    md5: toHex(digest),
    frames,
  };
}
