/**
 * AIFF / AIFF-C 읽기(PCM 8/16/24/32비트, 빅엔디언. AIFF-C의 "sowt"는 리틀엔디언).
 * Chrome이 AIFF를 못 여는 경우가 있어서 직접 읽는다.
 */
import { AudioFileError, type Pcm } from '../flac/types';

const fourcc = (b: Uint8Array, o: number) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);

/** 80비트 확장 정밀도 실수(샘플레이트) */
function extended(b: Uint8Array, o: number): number {
  const exp = ((b[o] & 0x7f) << 8) | b[o + 1];
  let mant = 0;
  for (let i = 0; i < 8; i++) mant = mant * 256 + b[o + 2 + i];
  if (exp === 0 && mant === 0) return 0;
  return (b[o] & 0x80 ? -1 : 1) * mant * Math.pow(2, exp - 16383 - 63);
}

export function isAiff(b: Uint8Array): boolean {
  return b.length >= 12 && fourcc(b, 0) === 'FORM' && (fourcc(b, 8) === 'AIFF' || fourcc(b, 8) === 'AIFC');
}

export function decodeAiff(bytes: Uint8Array): Pcm {
  if (!isAiff(bytes)) throw new AudioFileError('AIFF 파일이 아닙니다.');
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const aifc = fourcc(bytes, 8) === 'AIFC';
  let channels = 0;
  let frames = 0;
  let bits = 0;
  let rate = 0;
  let little = false;
  let dataStart = -1;
  let o = 12;
  while (o + 8 <= bytes.length) {
    const id = fourcc(bytes, o);
    const size = dv.getUint32(o + 4);
    const body = o + 8;
    if (id === 'COMM') {
      channels = dv.getUint16(body);
      frames = dv.getUint32(body + 2);
      bits = dv.getUint16(body + 6);
      rate = extended(bytes, body + 8);
      if (aifc) {
        const comp = fourcc(bytes, body + 18);
        if (comp === 'sowt') little = true;
        else if (comp !== 'NONE' && comp !== 'twos') throw new AudioFileError(`압축된 AIFF-C(${comp})는 읽을 수 없습니다.`);
      }
    } else if (id === 'SSND') {
      dataStart = body + 8 + dv.getUint32(body);
    }
    o = body + size + (size & 1);
  }
  if (!channels || !bits || !rate || dataStart < 0) throw new AudioFileError('AIFF 헤더(COMM/SSND)를 읽지 못했습니다.');
  if (bits > 32) throw new AudioFileError(`${bits}비트 AIFF는 지원하지 않습니다.`);
  const bps = Math.ceil(bits / 8);
  frames = Math.min(frames, Math.floor((bytes.length - dataStart) / (bps * channels)));
  const out = Array.from({ length: channels }, () => new Int32Array(frames));
  let p = dataStart;
  for (let f = 0; f < frames; f++) {
    for (let c = 0; c < channels; c++, p += bps) {
      let v = 0;
      if (little) for (let i = bps - 1; i >= 0; i--) v = (v << 8) | bytes[p + i];
      else for (let i = 0; i < bps; i++) v = (v << 8) | bytes[p + i];
      // 부호 확장 후, 저장 단위보다 적은 비트(예: 20비트를 24비트에 담음)면 오른쪽으로 민다
      const shift = 32 - bps * 8;
      v = (v << shift) >> shift;
      out[c][f] = v >> (bps * 8 - bits);
    }
  }
  return { sampleRate: Math.round(rate), bitsPerSample: bits, channels: out };
}
