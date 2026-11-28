/** FLAC 프레임 헤더용 CRC-8 (다항식 0x07, 초기값 0). */
const CRC8 = (() => {
  const t = new Uint8Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) c = c & 0x80 ? ((c << 1) ^ 0x07) & 0xff : (c << 1) & 0xff;
    t[i] = c;
  }
  return t;
})();

export function crc8(b: Uint8Array, start = 0, end = b.length): number {
  let c = 0;
  for (let i = start; i < end; i++) c = CRC8[c ^ b[i]];
  return c;
}

/** FLAC 프레임 전체용 CRC-16 (다항식 0x8005, 초기값 0, 반사 없음). */
const CRC16 = (() => {
  const t = new Uint16Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i << 8;
    for (let j = 0; j < 8; j++) c = c & 0x8000 ? ((c << 1) ^ 0x8005) & 0xffff : (c << 1) & 0xffff;
    t[i] = c;
  }
  return t;
})();

export function crc16(b: Uint8Array, start = 0, end = b.length): number {
  let c = 0;
  for (let i = start; i < end; i++) c = ((c << 8) ^ CRC16[(c >> 8) ^ b[i]]) & 0xffff;
  return c;
}

/** ZIP용 CRC-32 (IEEE). */
const CRC32 = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[i] = c >>> 0;
  }
  return t;
})();

export function crc32(b: Uint8Array, prev = 0): number {
  let c = ~prev >>> 0;
  for (let i = 0; i < b.length; i++) c = CRC32[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return ~c >>> 0;
}

/** MD5 (RFC 1321). FLAC STREAMINFO에 원본 샘플의 MD5가 들어간다. 조금씩 넣을 수 있다. */
export class Md5 {
  private h = new Int32Array([0x67452301, 0xefcdab89 | 0, 0x98badcfe | 0, 0x10325476]);
  private block = new Uint8Array(64);
  private blockLen = 0;
  private total = 0;
  private readonly w = new Int32Array(16);

  private static readonly K = (() => {
    const k = new Int32Array(64);
    for (let i = 0; i < 64; i++) k[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) | 0;
    return k;
  })();
  private static readonly S = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 4, 11,
    16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
  ];

  private compress(b: Uint8Array, o: number) {
    const w = this.w;
    for (let i = 0; i < 16; i++) w[i] = b[o + i * 4] | (b[o + i * 4 + 1] << 8) | (b[o + i * 4 + 2] << 16) | (b[o + i * 4 + 3] << 24);
    let [a, bb, c, d] = this.h;
    const K = Md5.K;
    const S = Md5.S;
    for (let i = 0; i < 64; i++) {
      let f: number;
      let g: number;
      if (i < 16) {
        f = (bb & c) | (~bb & d);
        g = i;
      } else if (i < 32) {
        f = (d & bb) | (~d & c);
        g = (5 * i + 1) & 15;
      } else if (i < 48) {
        f = bb ^ c ^ d;
        g = (3 * i + 5) & 15;
      } else {
        f = c ^ (bb | ~d);
        g = (7 * i) & 15;
      }
      const tmp = d;
      d = c;
      c = bb;
      const x = (a + f + K[i] + w[g]) | 0;
      bb = (bb + ((x << S[i]) | (x >>> (32 - S[i])))) | 0;
      a = tmp;
    }
    this.h[0] = (this.h[0] + a) | 0;
    this.h[1] = (this.h[1] + bb) | 0;
    this.h[2] = (this.h[2] + c) | 0;
    this.h[3] = (this.h[3] + d) | 0;
  }

  update(data: Uint8Array): this {
    let i = 0;
    this.total += data.length;
    if (this.blockLen) {
      const need = 64 - this.blockLen;
      const take = Math.min(need, data.length);
      this.block.set(data.subarray(0, take), this.blockLen);
      this.blockLen += take;
      i = take;
      if (this.blockLen < 64) return this;
      this.compress(this.block, 0);
      this.blockLen = 0;
    }
    for (; i + 64 <= data.length; i += 64) this.compress(data, i);
    if (i < data.length) {
      this.block.set(data.subarray(i), 0);
      this.blockLen = data.length - i;
    }
    return this;
  }

  digest(): Uint8Array {
    const bits = this.total * 8;
    const pad = new Uint8Array(((this.blockLen < 56 ? 56 : 120) - this.blockLen) + 8);
    pad[0] = 0x80;
    const lo = bits >>> 0;
    const hi = Math.floor(bits / 2 ** 32);
    const p = pad.length - 8;
    for (let j = 0; j < 4; j++) {
      pad[p + j] = (lo >>> (8 * j)) & 0xff;
      pad[p + 4 + j] = (hi >>> (8 * j)) & 0xff;
    }
    const total = this.total;
    this.update(pad);
    this.total = total;
    const out = new Uint8Array(16);
    for (let j = 0; j < 4; j++) for (let k = 0; k < 4; k++) out[j * 4 + k] = (this.h[j] >>> (8 * k)) & 0xff;
    return out;
  }
}

export const toHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

/**
 * FLAC 규칙대로 샘플의 MD5를 갱신한다: 채널을 번갈아(interleave), 샘플마다 ceil(bps/8)바이트 리틀엔디언 부호 있는 정수.
 */
export function md5UpdateSamples(md5: Md5, channels: Int32Array[], start: number, end: number, bps: number): void {
  const bytesPer = Math.ceil(bps / 8);
  const nch = channels.length;
  const CH = 4096;
  const tmp = new Uint8Array(CH * nch * bytesPer);
  for (let s = start; s < end; s += CH) {
    const e = Math.min(end, s + CH);
    let o = 0;
    for (let i = s; i < e; i++) {
      for (let c = 0; c < nch; c++) {
        const v = channels[c][i];
        for (let k = 0; k < bytesPer; k++) tmp[o++] = (v >> (8 * k)) & 0xff;
      }
    }
    md5.update(tmp.subarray(0, o));
  }
}
