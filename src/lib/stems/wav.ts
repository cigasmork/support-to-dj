/** 분리한 스템(float) → WAV(16/24비트 정수, TPDF 디더 없이 반올림·잘림) */
import { encodeWav } from '../flac/wav';

export function floatToWav(channels: Float32Array[], sampleRate: number, bits: 16 | 24 = 24): { bytes: Uint8Array; clipped: number } {
  const max = 2 ** (bits - 1) - 1;
  let clipped = 0;
  const pcm = channels.map((c) =>
    Int32Array.from(c, (v) => {
      const x = Math.round(v * max);
      if (x > max || x < -max - 1) clipped++;
      return Math.max(-max - 1, Math.min(max, x));
    }),
  );
  return { bytes: encodeWav({ sampleRate, bitsPerSample: bits, channels: pcm }), clipped };
}
