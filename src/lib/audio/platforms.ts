/**
 * 스트리밍 플랫폼 음량 정규화(2026-11 조사). 공식 문서에 수치가 있는 곳은 Spotify뿐이라
 * 나머지는 "비공식"으로 표시한다. 바뀔 수 있으니 화면에도 출처와 함께 보여 준다.
 */

export interface Platform {
  name: string;
  /** 목표 통합 음량(LUFS) */
  target: number;
  /** 조용한 곡도 올리는지 */
  raises: boolean;
  /** 올릴 때 지킬 트루 피크 상한(dBTP). 없으면 undefined */
  peakLimit?: number;
  official: boolean;
  source: string;
  note?: string;
}

export const PLATFORMS: Platform[] = [
  {
    name: 'Spotify',
    target: -14,
    raises: true,
    peakLimit: -1,
    official: true,
    source: 'support.spotify.com/us/artists/article/loudness-normalization/',
    note: '기본 "보통". 크게 −11, 작게 −19. 올릴 때는 피크 여유(−1dB) 안에서만',
  },
  { name: 'Apple Music', target: -16, raises: true, official: false, source: 'support.apple.com/HT213479(동작만 공식), 수치는 AES TD1008 기반 추정' },
  { name: 'YouTube', target: -14, raises: false, official: false, source: 'support.google.com/youtube/answer/14106294(동작만 공식)' },
  { name: 'Tidal', target: -14, raises: false, official: false, source: '사용자 보고(2016~2018)' },
  { name: 'Amazon Music', target: -14, raises: false, official: false, source: '보도마다 다름' },
  { name: 'Deezer', target: -15, raises: false, official: false, source: 'Deezer 커뮤니티 모더레이터(2019)' },
  { name: 'SoundCloud', target: -14, raises: true, peakLimit: -1, official: false, source: 'help.soundcloud.com 권장값(검색 요약으로만 확인)' },
];

export interface Penalty {
  platform: Platform;
  /** 플랫폼이 실제로 바꾸는 양(dB, 음수 = 줄임) */
  gainDb: number;
  /** 올려야 하지만 피크 여유 때문에 덜 올린 양 */
  limitedDb?: number;
}

export function penalties(integrated: number, truePeakDb: number): Penalty[] {
  if (!Number.isFinite(integrated)) return [];
  return PLATFORMS.map((p) => {
    let gain = p.target - integrated;
    let limited: number | undefined;
    if (gain > 0 && !p.raises) gain = 0;
    if (gain > 0 && p.peakLimit !== undefined && Number.isFinite(truePeakDb)) {
      const room = p.peakLimit - truePeakDb;
      if (gain > room) {
        limited = gain - Math.max(0, room);
        gain = Math.max(0, room);
      }
    }
    return { platform: p, gainDb: Math.round(gain * 10) / 10, ...(limited ? { limitedDb: Math.round(limited * 10) / 10 } : {}) };
  });
}
