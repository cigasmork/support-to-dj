/**
 * 320/무손실 판정. 판정표는 LAME·AAC 인코더의 기본 저역 통과 주파수를 바탕으로 한 경험값이다.
 *   ~16.5kHz → 128kbps 이하, ~17.5 → 128~160, ~19.2 → 192 안팎, ~19.8 → 224~256, 그 위 → 320 또는 무손실
 */

export type Verdict = 'ok' | 'suspect' | 'fake' | 'unknown';

export const VERDICT_LABEL: Record<Verdict, string> = {
  ok: '정상',
  suspect: '의심',
  fake: '가짜 가능성 높음',
  unknown: '판단 어려움',
};

export interface QualityInput {
  /** 파일 형식(확장자 기준) */
  container: string;
  /** 무손실 형식인가(wav/aiff/flac, 700kbps 넘는 m4a = ALAC) */
  lossless: boolean;
  /** 파일 크기 ÷ 길이로 계산한 비트레이트 */
  kbps?: number;
  sampleRate: number;
  cutoffHz: number;
  sharp: boolean;
  /** 저장 비트 수와 실제로 쓰인 비트 수(무손실 정수 PCM만) */
  bits?: number;
  usedBits?: number;
}

export interface QualityResult {
  verdict: Verdict;
  /** 차단 주파수로 본 원래 음질 */
  estimate: string;
  reasons: string[];
}

export function estimateFromCutoff(hz: number, sharp: boolean): string {
  if (!sharp) return '320kbps 또는 무손실 수준';
  if (hz < 15500) return '128kbps보다 낮은 수준';
  if (hz < 16700) return '128kbps 수준';
  if (hz < 17700) return '128~160kbps 수준';
  if (hz < 19200) return '192kbps 안팎';
  if (hz < 19800) return '224~256kbps 수준';
  if (hz < 20700) return '320kbps 수준';
  return '320kbps 또는 무손실 수준';
}

const khz = (hz: number) => `${(hz / 1000).toFixed(1)}kHz`;

export function judgeQuality(q: QualityInput): QualityResult {
  const reasons: string[] = [];
  let verdict: Verdict = 'ok';
  const raise = (v: Verdict) => {
    const rank: Record<Verdict, number> = { ok: 0, unknown: 1, suspect: 2, fake: 3 };
    if (rank[v] > rank[verdict]) verdict = v;
  };
  // 판정표는 MP3·AAC 인코더 기준. Opus·Vorbis는 낮은 비트레이트에서도 고역을 20kHz까지 남겨서 맞지 않는다
  const mp3Like = q.lossless || ['mp3', 'm4a', 'aac', 'mp4'].includes(q.container);
  const est = mp3Like ? estimateFromCutoff(q.cutoffHz, q.sharp) : `${khz(q.cutoffHz)}에서 차단(이 형식은 비트레이트로 추정하지 않아요)`;
  const nyq = q.sampleRate / 2;

  if (q.sharp) reasons.push(mp3Like ? `${khz(q.cutoffHz)} 위가 칼같이 잘려 있어요(${est}).` : `${khz(q.cutoffHz)} 위가 잘려 있어요.`);
  else reasons.push(`고역이 ${khz(q.cutoffHz)}까지 자연스럽게 이어져요.`);

  if (q.lossless) {
    if (q.sharp && q.cutoffHz < 19800) {
      raise('fake');
      reasons.push(`무손실 형식(${q.container.toUpperCase()})인데 손실 압축 흔적이 있어요. MP3 같은 파일을 변환한 것으로 보여요.`);
    } else if (q.sharp && q.cutoffHz < 20700) {
      raise('suspect');
      reasons.push('320kbps MP3를 무손실로 바꾼 파일일 수 있어요. 마스터링에서 20kHz를 자른 곡일 수도 있어요.');
    } else if (!q.sharp && q.cutoffHz < 16000) {
      raise('unknown');
      reasons.push('고역이 원래 적은 곡이라 판단하기 어려워요.');
    }
    if (q.sampleRate > 48000 && q.cutoffHz <= 24500) {
      raise('suspect');
      reasons.push(`${Math.round(q.sampleRate / 1000)}kHz 고해상도인데 ${khz(q.cutoffHz)} 위가 비어 있어요. 44.1/48kHz 음원을 올린 것으로 보여요.`);
    }
    if (q.bits && q.usedBits !== undefined && q.bits > 16 && q.usedBits <= 16) {
      raise('suspect');
      reasons.push(`${q.bits}비트 파일인데 실제로는 ${q.usedBits}비트만 쓰여요. 16비트 음원을 늘린 파일이에요.`);
    }
  } else {
    const k = q.kbps ? Math.round(q.kbps) : undefined;
    if (!mp3Like) {
      if (k && k < 256) reasons.push(`파일 자체가 ${k}kbps예요. 클럽에서 틀려면 320kbps MP3나 무손실로 바꾸세요.`);
    } else if (k && k >= 256) {
      if (q.sharp && q.cutoffHz < 17700) {
        raise('fake');
        reasons.push(`파일은 ${k}kbps인데 음질은 ${est}예요. 낮은 음질을 다시 인코딩한 가짜 ${k >= 300 ? '320' : k}일 가능성이 높아요.`);
      } else if (q.sharp && q.cutoffHz < 19200) {
        raise('suspect');
        reasons.push(`파일은 ${k}kbps인데 차단 주파수가 ${khz(q.cutoffHz)}로 낮아요. 192kbps 정도를 다시 인코딩했을 수 있어요.`);
      }
    } else if (k && k >= 180 && q.sharp && q.cutoffHz < 16700) {
      raise('suspect');
      reasons.push(`파일은 ${k}kbps인데 음질은 ${est}예요.`);
    } else if (k && k < 256) {
      reasons.push(`파일 자체가 ${k}kbps예요. 클럽에서 틀려면 320kbps나 무손실로 바꾸세요.`);
    }
  }
  if (q.cutoffHz >= nyq - 300 && q.sharp) reasons.push('나이퀴스트(샘플레이트의 절반) 바로 아래라 정상 범위예요.');
  return { verdict, estimate: est, reasons };
}
