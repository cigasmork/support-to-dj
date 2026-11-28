/** MSB부터 채우는 비트 쓰기. FLAC 프레임과 메타데이터에 쓴다. */
export class BitWriter {
  private buf: Uint8Array;
  private len = 0;
  private acc = 0; // 아직 바이트로 내보내지 않은 비트(최대 7개 + 이번에 넣는 24개)
  private n = 0;

  constructor(initial = 1 << 16) {
    this.buf = new Uint8Array(initial);
  }

  private ensure(extra: number) {
    if (this.len + extra <= this.buf.length) return;
    let size = this.buf.length * 2;
    while (size < this.len + extra) size *= 2;
    const next = new Uint8Array(size);
    next.set(this.buf.subarray(0, this.len));
    this.buf = next;
  }

  /** 부호 없는 값 v를 bits 비트로 쓴다(bits ≤ 32). */
  write(v: number, bits: number): void {
    if (bits === 0) return;
    if (bits > 24) {
      const hi = bits - 24;
      this.write(Math.floor(v / 0x1000000), hi);
      this.write(v % 0x1000000, 24);
      return;
    }
    this.ensure(4);
    this.acc = (this.acc << bits) | (v & ((1 << bits) - 1));
    this.n += bits;
    while (this.n >= 8) {
      this.n -= 8;
      this.buf[this.len++] = (this.acc >>> this.n) & 0xff;
    }
    this.acc &= (1 << this.n) - 1;
  }

  /** 2의 보수 부호 있는 값을 bits 비트로 쓴다. */
  writeSigned(v: number, bits: number): void {
    this.write(v < 0 ? v + 2 ** bits : v, bits);
  }

  /** q개의 0 다음에 1. */
  writeUnary(q: number): void {
    while (q >= 24) {
      this.write(0, 24);
      q -= 24;
    }
    this.write(1, q + 1);
  }

  /** Rice 부호: 지그재그 변환한 u를 몫(단항) + 하위 k비트로. */
  writeRice(r: number, k: number): void {
    const u = r >= 0 ? r * 2 : -r * 2 - 1;
    const q = Math.floor(u / 2 ** k);
    this.writeUnary(q);
    if (k) this.write(u - q * 2 ** k, k);
  }

  writeBytes(b: Uint8Array): void {
    if (this.n !== 0) {
      for (const x of b) this.write(x, 8);
      return;
    }
    this.ensure(b.length);
    this.buf.set(b, this.len);
    this.len += b.length;
  }

  /** 남은 비트를 0으로 채워 바이트 경계에 맞춘다. */
  align(): void {
    if (this.n) this.write(0, 8 - this.n);
  }

  reset(): void {
    this.len = 0;
    this.acc = 0;
    this.n = 0;
  }

  get bitLength(): number {
    return this.len * 8 + this.n;
  }

  /** 지금까지 쓴 바이트(정렬된 상태여야 함). */
  bytes(): Uint8Array {
    if (this.n) throw new Error('BitWriter가 바이트 경계에 있지 않습니다');
    return this.buf.subarray(0, this.len);
  }
}

/** MSB부터 읽는 비트 읽기. */
export class BitReader {
  pos = 0; // 비트 위치
  constructor(private readonly b: Uint8Array, startByte = 0) {
    this.pos = startByte * 8;
  }

  get bytePos(): number {
    return this.pos >> 3;
  }

  /** bits ≤ 32 */
  read(bits: number): number {
    let v = 0;
    while (bits > 0) {
      const idx = this.pos >> 3;
      if (idx >= this.b.length) throw new RangeError('FLAC 데이터가 중간에 끝났습니다');
      const off = this.pos & 7;
      const avail = 8 - off;
      const take = avail < bits ? avail : bits;
      const chunk = (this.b[idx] >> (avail - take)) & ((1 << take) - 1);
      v = v * (1 << take) + chunk;
      bits -= take;
      this.pos += take;
    }
    return v;
  }

  readSigned(bits: number): number {
    const v = this.read(bits);
    return v >= 2 ** (bits - 1) ? v - 2 ** bits : v;
  }

  /** 1이 나올 때까지 0의 개수. */
  readUnary(): number {
    let q = 0;
    for (;;) {
      const idx = this.pos >> 3;
      if (idx >= this.b.length) throw new RangeError('FLAC 데이터가 중간에 끝났습니다');
      const off = this.pos & 7;
      const rest = (this.b[idx] << off) & 0xff; // 남은 비트를 위로 붙임
      if (rest === 0) {
        q += 8 - off;
        this.pos += 8 - off;
        continue;
      }
      const z = Math.clz32(rest) - 24;
      q += z;
      this.pos += z + 1;
      return q;
    }
  }

  readRice(k: number): number {
    const q = this.readUnary();
    const u = k ? q * 2 ** k + this.read(k) : q;
    return u % 2 === 0 ? u / 2 : -(u + 1) / 2;
  }

  alignToByte(): void {
    this.pos = (this.pos + 7) & ~7;
  }
}
