/**
 * 항목별 고치는 법. 원본 앱에 맞는 안내를 보여준다.
 * 메뉴 이름은 앱 버전에 따라 조금 다를 수 있어서, 화면에도 그렇게 적는다.
 */
import type { Platform } from '../library/types';
import type { CheckId } from './checks';

type Guide = Partial<Record<Platform, string[]>> & { any?: string[] };

const ANALYZE: Guide = {
  rekordbox: ['곡들을 고르고 우클릭 › 트랙 분석(Analyze Track).', '환경설정 › 분석에서 BPM·KEY 분석이 켜져 있는지 확인하세요.'],
  traktor: ['곡들을 고르고 우클릭 › Analyze (Async).', '이미 분석된 곡이면 Special에서 BPM·Key를 골라 다시 분석하세요.'],
  serato: ['곡들을 크레이트에 모으고 왼쪽 위 Analyze Files를 누르세요.', 'Set BPM, Set Key 옵션이 켜져 있어야 합니다.'],
  virtualdj: ['곡들을 고르고 우클릭 › Batch › Analyze(또는 Scan for BPMs).'],
  apple: ['Apple Music은 BPM·키를 분석하지 않습니다. DJ 앱에서 분석하거나 Mixed In Key 같은 도구로 태그를 넣으세요.'],
};

const GUIDES: Record<CheckId, Guide> = {
  noBpm: ANALYZE,
  noKey: {
    ...ANALYZE,
    any: ['키 분석 도구(Mixed In Key 등)로 태그를 넣은 뒤 DJ 앱에서 태그를 다시 읽어도 됩니다.'],
  },
  noBeatgrid: ANALYZE,
  bpmOctave: {
    rekordbox: [
      '환경설정 › 분석 › BPM 범위를 장르에 맞게 고른 뒤(예: 하우스 88–175) 다시 분석하세요.',
      '한 곡만이면 그리드 편집 화면에서 BPM 값을 직접 고칠 수 있습니다.',
    ],
    traktor: ['곡을 덱에 올리고 Grid 패널의 ×2 또는 /2 버튼을 누르세요.', '여러 곡이면 환경설정 › Analyze Options의 BPM 범위를 바꾸고 다시 분석하세요.'],
    serato: ['Analyze Files 옆 BPM 범위를 장르에 맞게 고르고 다시 분석하세요.', '한 곡만이면 BPM 칸을 두 번 눌러 직접 고칠 수 있습니다.'],
    virtualdj: ['곡 정보(Tag Editor)에서 BPM을 고치거나 BPM 편집기에서 ×2 / ÷2로 바꾸세요.'],
    apple: ['곡 정보 › 파일(또는 정보) 탭의 BPM 칸을 직접 고치세요.'],
  },
  lowBitrate: {
    any: [
      '같은 곡을 320kbps MP3나 무손실(WAV·AIFF·FLAC)로 다시 구하세요. 곡마다 있는 구매처 검색 링크를 쓰세요.',
      '낮은 음질 파일을 320으로 다시 인코딩해도 음질은 돌아오지 않습니다.',
    ],
  },
  suspect320: {
    any: [
      '크기로 계산한 값이라 확정은 아닙니다(VBR 파일이면 오차가 큼). 의심되면 같은 곡을 믿을 만한 곳에서 다시 구하세요.',
      '"오디오 분석" 탭에 그 파일을 넣으면 스펙트럼으로 실제 음질(고역이 잘린 주파수)을 확인할 수 있어요.',
    ],
  },
  noCues: {
    rekordbox: ['곡을 덱에 올리고 퍼포먼스 패드(HOT CUE)를 눌러 들어갈 지점·드롭·브레이크에 찍으세요.'],
    traktor: ['곡을 덱에 올리고 Cue 패널에서 핫큐 1~8에 지점을 저장하세요.'],
    serato: [
      'Serato는 큐를 database V2가 아니라 음원 파일에 저장해요. 먼저 라이브러리 화면의 "음악 폴더 고르기"로 이미 찍어 둔 큐를 읽어 오세요.',
      '그래도 없으면 곡을 덱에 올리고 Cues 패널의 + 버튼(또는 숫자 키 1~8)으로 찍으세요.',
    ],
    virtualdj: ['곡을 덱에 올리고 Hot Cues 패드로 지점을 저장하세요.'],
    any: ['최소한 들어갈 지점(첫 박) 하나와 드롭 하나는 찍어 두세요.'],
  },
  bpmFlow: {
    any: ['플레이리스트 순서를 바꾸거나, 사이에 중간 BPM 곡을 넣으세요.', '일부러 템포를 바꾸는 곳이면 컷이나 효과로 넘어가면 됩니다.'],
  },
  duplicate: {
    any: [
      '지울 후보에만 있는 핫큐·태그가 있으면 먼저 "큐·태그 합치기"로 남길 파일에 옮기세요(아래 상자).',
      '"지울 후보"만 플레이리스트로 내보내 DJ 앱에 가져온 뒤, 확인하고 지우세요.',
      '남길 파일은 무손실 → 비트레이트 → 핫큐 수 → 재생 수 순으로 골랐습니다.',
    ],
  },
  metadata: {
    rekordbox: ['곡을 고르고 우클릭 › 정보(Track info)에서 고치세요.'],
    traktor: ['곡을 고르고 우클릭 › Edit에서 고치세요.'],
    serato: ['라이브러리 표의 칸을 두 번 눌러 바로 고칠 수 있습니다.'],
    virtualdj: ['곡을 고르고 우클릭 › Tag Editor에서 고치세요.'],
    apple: ['곡을 고르고 정보 가져오기(⌘I)에서 고치세요.'],
  },
  forgotten: {
    any: ['문제는 아닙니다. 다음 셋에 넣을 만한지 다시 들어 보세요. 플레이리스트로 내보내면 한 번에 들을 수 있습니다.'],
  },
};

export function guideFor(check: CheckId, platform: Platform): string[] {
  const g = GUIDES[check];
  return [...(g[platform] ?? []), ...(g.any ?? [])];
}

/** 구매처 검색 링크. 사용자 데이터는 보내지 않고 검색어(아티스트 + 제목)만 쓴다. */
export function storeLinks(artist: string, title: string): { name: string; url: string }[] {
  const q = encodeURIComponent(`${artist} ${title}`.trim());
  return [
    { name: 'Beatport', url: `https://www.beatport.com/search?q=${q}` },
    { name: 'Bandcamp', url: `https://bandcamp.com/search?q=${q}` },
    { name: 'Traxsource', url: `https://www.traxsource.com/search?term=${q}` },
  ];
}
