/**
 * WAV(RIFF) 읽기: PCM 8/16/24비트, IEEE float 32/64비트, WAVE_FORMAT_EXTENSIBLE.
 * 기존 태그(LIST/INFO, id3 청크)도 읽는다.
 */
import { parseId3 } from './id3';
import { AudioFileError, type AudioTags, type Pcm, type Picture } from './types';

const PCM = 1;
const FLOAT = 3;
const EXTENSIBLE = 0xfffe;

export interface WavHeader {
  sampleRate: number;
  channels: number;
  /** 원본 샘플 비트 수 */
  sourceBits: number;
  format: 'pcm' | 'float';
  dataOffset: number;
  dataLength: number;
  frames: number;
  durationSec: number;
  tags: AudioTags;
  picture?: Picture;
  /** 원본에 있던 청크 이름들(정보 표시용) */
  chunks: string[];
}

/** float를 정수로 바꾼 결과 */
export interface FloatConversion {
  /** 모든 샘플이 정확히 표현됐는가(= 무손실) */
  exact: boolean;
  /** 최대 오차(1.0 = 풀스케일). exact면 0 */
  maxError: number;
  /** 풀스케일(±1.0)을 넘은 샘플 수(잘림) */
  clipped: number;
}

export interface WavDecoded {
  header: WavHeader;
  pcm: Pcm;
  float?: FloatConversion;
}

const LIST_INFO: Record<string, keyof AudioTags> = {
  INAM: 'title',
  IART: 'artist',
  IPRD: 'album',
  IGNR: 'genre',
  ICRD: 'year',
  ICMT: 'comment',
  ITRK: 'trackNumber',
  IPRT: 'trackNumber',
  ISRC: 'isrc',
  IMUS: 'composer',
  ILBL: 'label',
  IPUB: 'label',
  IBPM: 'bpm',
  IKEY: 'key',
};

function fourcc(b: Uint8Array, o: number): string {
  return String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);
}

function decodeInfoText(b: Uint8Array): string {
  const s = b.subarray(0, b.indexOf(0) >= 0 ? b.indexOf(0) : b.length);
  const utf8 = new TextDecoder('utf-8', { fatal: false }).decode(s);
  return (utf8.includes('�') ? new TextDecoder('latin1').decode(s) : utf8).trim();
}

/** 헤더와 태그만 읽는다(샘플 변환 없음). 큰 파일 미리보기용. */
export function readWavHeader(bytes: Uint8Array): WavHeader {
  if (bytes.length < 12) throw new AudioFileError('WAV 파일이 너무 짧습니다.');
  const riff = fourcc(bytes, 0);
  if (riff === 'RF64') throw new AudioFileError('4GB가 넘는 WAV(RF64)는 아직 지원하지 않습니다.');
  if (riff === 'RIFX') throw new AudioFileError('빅엔디언 WAV(RIFX)는 지원하지 않습니다.');
  if (riff !== 'RIFF' || fourcc(bytes, 8) !== 'WAVE') throw new AudioFileError('WAV 파일이 아닙니다.');
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  let fmt: { tag: number; channels: number; sampleRate: number; blockAlign: number; bits: number } | undefined;
  let dataOffset = -1;
  let dataLength = 0;
  const tags: AudioTags = {};
  let picture: Picture | undefined;
  const chunks: string[] = [];

  let o = 12;
  while (o + 8 <= bytes.length) {
    const id = fourcc(bytes, o);
    let size = dv.getUint32(o + 4, true);
    const body = o + 8;
    chunks.push(id.trim());
    if (id === 'data') {
      // 녹음 중 잘린 파일은 크기가 0이거나 0xFFFFFFFF인 경우가 있다 → 파일 끝까지
      if (size === 0 || size === 0xffffffff || body + size > bytes.length) size = bytes.length - body;
      dataOffset = body;
      dataLength = size;
    } else if (id === 'fmt ') {
      let tag = dv.getUint16(body, true);
      const bits = dv.getUint16(body + 14, true);
      if (tag === EXTENSIBLE && size >= 40) tag = dv.getUint16(body + 24, true); // SubFormat GUID 앞 2바이트
      fmt = {
        tag,
        channels: dv.getUint16(body + 2, true),
        sampleRate: dv.getUint32(body + 4, true),
        blockAlign: dv.getUint16(body + 12, true),
        bits,
      };
    } else if (id === 'LIST' && fourcc(bytes, body) === 'INFO') {
      let p = body + 4;
      const end = Math.min(bytes.length, body + size);
      while (p + 8 <= end) {
        const sid = fourcc(bytes, p);
        const ssize = dv.getUint32(p + 4, true);
        const key = LIST_INFO[sid];
        if (key && !tags[key]) {
          let v = decodeInfoText(bytes.subarray(p + 8, Math.min(end, p + 8 + ssize)));
          if (key === 'year') v = v.slice(0, 4);
          if (v) tags[key] = v;
        }
        p += 8 + ssize + (ssize & 1);
      }
    } else if (id === 'id3 ' || id === 'ID3 ') {
      const r = parseId3(bytes.subarray(body, Math.min(bytes.length, body + size)));
      // id3가 LIST/INFO보다 정보가 많은 경우가 보통이라 우선한다.
      for (const [k, v] of Object.entries(r.tags)) if (v) tags[k as keyof AudioTags] = v;
      picture = r.picture ?? picture;
    }
    if (id === 'data' && body + size >= bytes.length) break;
    o = body + size + (size & 1);
  }

  if (!fmt) throw new AudioFileError('WAV에 fmt 청크가 없습니다.');
  if (dataOffset < 0) throw new AudioFileError('WAV에 오디오 데이터(data 청크)가 없습니다.');
  if (fmt.channels < 1 || fmt.channels > 8) throw new AudioFileError(`채널 수 ${fmt.channels}는 지원하지 않습니다(1~8).`);
  if (fmt.sampleRate < 1 || fmt.sampleRate > 655350) throw new AudioFileError('샘플레이트가 올바르지 않습니다.');

  let format: 'pcm' | 'float';
  if (fmt.tag === PCM) {
    if (![8, 16, 24].includes(fmt.bits)) {
      throw new AudioFileError(
        fmt.bits === 32
          ? '32비트 정수 WAV는 지원하는 FLAC 플레이어가 적어서 아직 변환하지 않습니다.'
          : `${fmt.bits}비트 PCM은 지원하지 않습니다.`,
      );
    }
    format = 'pcm';
  } else if (fmt.tag === FLOAT) {
    if (fmt.bits !== 32 && fmt.bits !== 64) throw new AudioFileError(`${fmt.bits}비트 float WAV는 지원하지 않습니다.`);
    format = 'float';
  } else {
    throw new AudioFileError(`압축된 WAV(포맷 코드 ${fmt.tag})는 지원하지 않습니다. PCM 또는 float WAV만 변환할 수 있습니다.`);
  }

  const bytesPer = fmt.bits / 8;
  const frameBytes = bytesPer * fmt.channels;
  const frames = Math.floor(dataLength / frameBytes);
  return {
    sampleRate: fmt.sampleRate,
    channels: fmt.channels,
    sourceBits: fmt.bits,
    format,
    dataOffset,
    dataLength: frames * frameBytes,
    frames,
    durationSec: frames / fmt.sampleRate,
    tags,
    picture,
    chunks,
  };
}

/**
 * float 샘플을 정수로 바꾼다. 16비트 → 24비트 순으로 "정확히 표현되는지" 확인해서,
 * 되면 무손실로 그 비트 수를 쓰고, 안 되면 24비트로 반올림한다.
 */
function floatToInt(src: Float32Array | Float64Array, channels: number, frames: number): { pcm: Int32Array[]; bits: number; info: FloatConversion } {
  const fits = (scale: number) => {
    for (let i = 0; i < src.length; i++) {
      const v = src[i] * scale;
      if (v !== Math.round(v) || v < -scale || v > scale - 1) return false;
    }
    return true;
  };
  const exactBits = fits(32768) ? 16 : fits(8388608) ? 24 : 0;
  const bits = exactBits || 24;
  const scale = 2 ** (bits - 1);
  const pcm = Array.from({ length: channels }, () => new Int32Array(frames));
  let maxError = 0;
  let clipped = 0;
  for (let f = 0, i = 0; f < frames; f++) {
    for (let c = 0; c < channels; c++, i++) {
      const x = src[i];
      let v = Math.round(x * scale);
      if (v > scale - 1) {
        v = scale - 1;
        clipped++;
      } else if (v < -scale) {
        v = -scale;
        clipped++;
      }
      pcm[c][f] = v;
      if (!exactBits) {
        const err = Math.abs(x - v / scale);
        if (err > maxError) maxError = err;
      }
    }
  }
  return { pcm, bits, info: { exact: exactBits > 0, maxError, clipped } };
}

/** 샘플까지 읽어서 채널별 정수 배열로 만든다. */
export function decodeWav(bytes: Uint8Array): WavDecoded {
  const header = readWavHeader(bytes);
  const { channels, frames, sourceBits, dataOffset } = header;
  const data = bytes.subarray(dataOffset, dataOffset + header.dataLength);

  if (header.format === 'float') {
    // 데이터가 4/8바이트 정렬이 아닐 수 있어서 복사해서 읽는다.
    const copy = data.slice();
    const src = sourceBits === 32 ? new Float32Array(copy.buffer, 0, frames * channels) : new Float64Array(copy.buffer, 0, frames * channels);
    const { pcm, bits, info } = floatToInt(src, channels, frames);
    return { header, pcm: { sampleRate: header.sampleRate, bitsPerSample: bits, channels: pcm }, float: info };
  }

  const pcm = Array.from({ length: channels }, () => new Int32Array(frames));
  let p = 0;
  if (sourceBits === 8) {
    for (let f = 0; f < frames; f++) for (let c = 0; c < channels; c++) pcm[c][f] = data[p++] - 128;
  } else if (sourceBits === 16) {
    for (let f = 0; f < frames; f++)
      for (let c = 0; c < channels; c++, p += 2) pcm[c][f] = ((data[p] | (data[p + 1] << 8)) << 16) >> 16;
  } else {
    for (let f = 0; f < frames; f++)
      for (let c = 0; c < channels; c++, p += 3) pcm[c][f] = ((data[p] | (data[p + 1] << 8) | (data[p + 2] << 16)) << 8) >> 8;
  }
  return { header, pcm: { sampleRate: header.sampleRate, bitsPerSample: sourceBits, channels: pcm } };
}

/** 정수 PCM → WAV 바이트(테스트용 합성 파일과 FLAC→WAV 되돌리기에 쓴다). */
export function encodeWav(pcm: Pcm): Uint8Array {
  const { sampleRate, bitsPerSample: bits, channels } = pcm;
  const nch = channels.length;
  const frames = channels[0]?.length ?? 0;
  const bytesPer = Math.ceil(bits / 8);
  const dataLen = frames * nch * bytesPer;
  const out = new Uint8Array(44 + dataLen + (dataLen & 1));
  const dv = new DataView(out.buffer);
  const w4 = (o: number, s: string) => {
    for (let i = 0; i < 4; i++) out[o + i] = s.charCodeAt(i);
  };
  w4(0, 'RIFF');
  dv.setUint32(4, out.length - 8, true);
  w4(8, 'WAVE');
  w4(12, 'fmt ');
  dv.setUint32(16, 16, true);
  dv.setUint16(20, PCM, true);
  dv.setUint16(22, nch, true);
  dv.setUint32(24, sampleRate, true);
  dv.setUint32(28, sampleRate * nch * bytesPer, true);
  dv.setUint16(32, nch * bytesPer, true);
  dv.setUint16(34, bytesPer * 8, true);
  w4(36, 'data');
  dv.setUint32(40, dataLen, true);
  let p = 44;
  for (let f = 0; f < frames; f++) {
    for (let c = 0; c < nch; c++) {
      const v = channels[c][f];
      if (bytesPer === 1) out[p++] = (v + 128) & 0xff;
      else for (let k = 0; k < bytesPer; k++) out[p++] = (v >> (8 * k)) & 0xff;
    }
  }
  return out;
}
