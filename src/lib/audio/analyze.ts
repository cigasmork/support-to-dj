/**
 * 오디오 분석 한 번에: 디코딩(무손실 형식은 직접) → 음량 → 스펙트럼 → 판정.
 * 워커와 테스트가 함께 쓴다. 브라우저 디코딩(MP3·AAC·OGG)은 메인 스레드에서 하고 float 채널만 넘긴다.
 */
import { decodeFlac } from '../flac/decoder';
import type { Pcm } from '../flac/types';
import { decodeWav } from '../flac/wav';
import { decodeAiff, isAiff } from './aiff';
import { measureLoudness, type LoudnessResult } from './loudness';
import { detectChords, type ChordResult } from './chords';
import { detectKey, type KeyResult } from './key';
import { judgeQuality, type QualityResult } from './quality';
import { ANALYSIS_RATE, detectTempo, onsetEnvelope, resampleTo, type TempoResult } from './rhythm';
import { detectStructure, type StructureResult } from './structure';
import { analyzeSpectrum, type SpectrumResult } from './spectrum';
import { waveform3, type Waveform } from './waveform';

/** 알고리즘이 바뀌면 올린다(저장된 결과를 다시 분석) */
export const ANALYSIS_VERSION = 6;

export interface DecodedAudio {
  sampleRate: number;
  channels: Float32Array[];
  /** 무손실 정수 PCM일 때 */
  bits?: number;
  usedBits?: number;
}

export interface AnalysisResult {
  version: number;
  name: string;
  size: number;
  container: string;
  lossless: boolean;
  sampleRate: number;
  channelCount: number;
  durationSec: number;
  bits?: number;
  usedBits?: number;
  kbps?: number;
  loudness: LoudnessResult;
  spectrum: SpectrumResult;
  quality: QualityResult;
  /** BPM·비트그리드(짧거나 박이 없으면 undefined) */
  tempo?: TempoResult;
  key?: KeyResult;
  /** 코드 구간과 반복 진행 */
  chords?: ChordResult;
  /** 곡 구조·오토 큐·에너지(박을 못 찾았거나 너무 짧으면 undefined) */
  structure?: StructureResult;
  waveform: Waveform;
  analyzedAt: string;
}

export const LOSSLESS_EXT = new Set(['wav', 'wave', 'aif', 'aiff', 'aifc', 'flac']);
export const extOf = (name: string) => name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? '';

/** 정수 PCM → float 채널. 실제로 쓰인 비트 수도 센다(하위 비트가 늘 0이면 부풀린 것). */
export function pcmToFloat(pcm: Pcm): DecodedAudio {
  const scale = 1 / Math.pow(2, pcm.bitsPerSample - 1);
  let or = 0;
  const channels = pcm.channels.map((c) => {
    const f = new Float32Array(c.length);
    for (let i = 0; i < c.length; i++) {
      const v = c[i];
      or |= v < 0 ? -v : v;
      f[i] = v * scale;
    }
    return f;
  });
  let tz = 0;
  if (or) while (((or >> tz) & 1) === 0 && tz < pcm.bitsPerSample) tz++;
  return { sampleRate: pcm.sampleRate, channels, bits: pcm.bitsPerSample, usedBits: or ? pcm.bitsPerSample - tz : 0 };
}

/** WAV·AIFF·FLAC을 직접 디코딩한다. 그 밖의 형식이면 undefined(브라우저에 맡긴다). */
export function decodeLossless(name: string, bytes: Uint8Array): DecodedAudio | undefined {
  const head = String.fromCharCode(...bytes.subarray(0, 4));
  if (head === 'RIFF' || head === 'RF64') {
    const d = decodeWav(bytes);
    const out = pcmToFloat(d.pcm);
    // float WAV는 정수로 바꾼 값이라 비트 검사는 의미가 없다
    return d.header.format === 'float' ? { ...out, bits: undefined, usedBits: undefined } : out;
  }
  if (isAiff(bytes)) return pcmToFloat(decodeAiff(bytes));
  if (head === 'fLaC' || (head.startsWith('ID3') && extOf(name) === 'flac')) return pcmToFloat(decodeFlac(bytes).pcm);
  return undefined;
}

export function analyzeDecoded(
  audio: DecodedAudio,
  meta: { name: string; size: number; lossless: boolean },
  onStage?: (stage: 'loudness' | 'spectrum' | 'rhythm') => void,
): AnalysisResult {
  const { sampleRate, channels } = audio;
  const n = channels[0]?.length ?? 0;
  const durationSec = n / sampleRate;
  onStage?.('loudness');
  const loudness = measureLoudness(channels, sampleRate);
  onStage?.('spectrum');
  let mono: Float32Array;
  if (channels.length === 1) mono = channels[0];
  else {
    mono = new Float32Array(n);
    for (const c of channels) for (let i = 0; i < n; i++) mono[i] += c[i] / channels.length;
  }
  const spectrum = analyzeSpectrum(mono, sampleRate);
  const waveform = waveform3(mono, sampleRate);
  onStage?.('rhythm');
  const small = resampleTo(mono, sampleRate);
  const onsets = onsetEnvelope(small);
  const rawKey = detectKey(small);
  // 지속적인 단일음은 음높이는 있어도 박자나 장·단조를 뒷받침하지 않는다.
  const chroma = rawKey?.chroma ?? [];
  const chromaTotal = chroma.reduce((a, b) => a + b, 0);
  const singlePitch = chromaTotal > 0 && Math.max(...chroma) / chromaTotal > 0.98;
  const windowSize = Math.floor(ANALYSIS_RATE / 4);
  let minPower = Infinity, maxPower = 0, windowCount = 0;
  for (let p = 0; p + windowSize <= small.length; p += windowSize) {
    let sum = 0;
    for (let i = p; i < p + windowSize; i++) sum += small[i] * small[i];
    const power = sum / windowSize;
    minPower = Math.min(minPower, power); maxPower = Math.max(maxPower, power); windowCount++;
  }
  const steady = windowCount >= 4 && maxPower > 1e-8 && minPower / maxPower > 0.95;
  const toneOnly = singlePitch && steady;
  const tempo = toneOnly ? undefined : detectTempo(onsets);
  const key = singlePitch ? undefined : rawKey;
  const structure = detectStructure(small, ANALYSIS_RATE, onsets, tempo, loudness.integrated);
  const chords = detectChords(small, {
    beatSec: tempo ? 60 / tempo.bpm : undefined,
    firstBeatSec: tempo?.firstBeatSec,
    downbeatSec: tempo?.downbeatSec,
    tuningCents: key?.tuningCents,
  });
  const container = extOf(meta.name) || 'audio';
  const kbps = durationSec > 0 ? (meta.size * 8) / durationSec / 1000 : undefined;
  // m4a는 비트레이트로 ALAC(무손실)인지 가린다
  const lossless = meta.lossless || (container === 'm4a' && (kbps ?? 0) >= 700);
  const quality = judgeQuality({
    container,
    lossless,
    kbps,
    sampleRate,
    cutoffHz: spectrum.cutoffHz,
    sharp: spectrum.sharp,
    bits: audio.bits,
    usedBits: audio.usedBits,
  });
  return {
    version: ANALYSIS_VERSION,
    name: meta.name,
    size: meta.size,
    container,
    lossless,
    sampleRate,
    channelCount: channels.length,
    durationSec,
    bits: audio.bits,
    usedBits: audio.usedBits,
    kbps: kbps !== undefined ? Math.round(kbps) : undefined,
    loudness,
    spectrum,
    quality,
    tempo,
    key,
    chords,
    structure,
    waveform,
    analyzedAt: new Date().toISOString(),
  };
}

// MP3 Layer III 비트레이트 표(kbps): [MPEG1, MPEG2/2.5]
const L3_KBPS = [
  [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
];

/** i 위치가 MP3 Layer III 프레임 헤더면 {샘플레이트, 프레임 길이} */
function mp3Frame(b: Uint8Array, i: number): { rate: number; len: number } | undefined {
  if (i + 4 > b.length || b[i] !== 0xff || (b[i + 1] & 0xe0) !== 0xe0) return undefined;
  const ver = (b[i + 1] >> 3) & 3; // 3 = MPEG1, 2 = MPEG2, 0 = MPEG2.5
  const layer = (b[i + 1] >> 1) & 3; // 1 = Layer III
  const bri = b[i + 2] >> 4;
  const sri = (b[i + 2] >> 2) & 3;
  if (ver === 1 || layer !== 1 || bri === 0 || bri === 15 || sri === 3) return undefined;
  const base = [44100, 48000, 32000][sri];
  const rate = ver === 3 ? base : ver === 2 ? base / 2 : base / 4;
  const kbps = L3_KBPS[ver === 3 ? 0 : 1][bri];
  const pad = (b[i + 2] >> 1) & 1;
  const len = Math.floor(((ver === 3 ? 144000 : 72000) * kbps) / rate) + pad;
  return { rate, len };
}

/**
 * 압축 형식의 원래 샘플레이트(브라우저 디코딩을 그 샘플레이트로 해서 리샘플을 피하려고). 모르면 undefined.
 * - MP3: ID3 태그 바로 뒤(앞쪽 4KB 안)의 프레임 헤더. 다음 프레임 헤더가 계산한 위치에 있어야 인정한다
 *   (다른 형식 데이터 속 우연한 0xFFE 패턴을 걸러 낸다).
 * - MP4(M4A): mp4a/alac 샘플 항목의 samplerate.
 * - WebM·OGG(Opus): 48kHz(Opus는 늘 48kHz로 디코딩된다).
 */
export function sniffSampleRate(bytes: Uint8Array): number | undefined {
  const tag = String.fromCharCode(...bytes.subarray(0, 4));
  if (tag === 'OggS' || (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3)) return 48000;
  let o = 0;
  if (tag.startsWith('ID3')) o = 10 + (((bytes[6] & 0x7f) << 21) | ((bytes[7] & 0x7f) << 14) | ((bytes[8] & 0x7f) << 7) | (bytes[9] & 0x7f));
  const end = Math.min(bytes.length - 3, o + 4096);
  for (let i = o; i < end; i++) {
    const f = mp3Frame(bytes, i);
    if (!f) continue;
    const next = mp3Frame(bytes, i + f.len);
    // 파일이 프레임 하나뿐이거나 끝이 잘렸으면 다음 헤더가 없을 수 있다
    if ((next && next.rate === f.rate) || i + f.len >= bytes.length) return f.rate;
  }
  // MP4: 'mp4a' 또는 'alac' 샘플 항목의 samplerate(16.16 고정소수점)
  for (let i = 0; i + 32 < bytes.length; i++) {
    if ((bytes[i] === 0x6d && bytes[i + 1] === 0x70 && bytes[i + 2] === 0x34 && bytes[i + 3] === 0x61) || (bytes[i] === 0x61 && bytes[i + 1] === 0x6c && bytes[i + 2] === 0x61 && bytes[i + 3] === 0x63)) {
      const rate = (bytes[i + 28] << 8) | bytes[i + 29];
      if (rate >= 8000 && rate <= 192000) return rate;
    }
  }
  return undefined;
}
