/**
 * 장르 정규화. "Tech-House", "tech house", "TECH_HOUSE" 같은 표기를 장르군 하나로 묶고,
 * 장르군마다 정상 BPM 범위를 둔다. Gig check의 BPM 두 배/절반 오류 감지와 Set builder가 쓴다.
 */

export type FamilyId =
  | 'hard-techno'
  | 'dnb'
  | 'dubstep'
  | 'trance'
  | 'psytrance'
  | 'techno'
  | 'tech-house'
  | 'deep-house'
  | 'afro-house'
  | 'house'
  | 'garage'
  | 'breaks'
  | 'disco'
  | 'amapiano'
  | 'reggaeton'
  | 'hip-hop'
  | 'downtempo'
  | 'ambient';

export interface Family {
  id: FamilyId;
  label: string;
  /** 정상 BPM 범위(양 끝 포함). 이 밖인데 ×2/÷2 하면 들어오면 BPM 오류로 의심한다. */
  bpm: [number, number];
  /** 원래 느리거나 템포가 들쭉날쭉한 장르. BPM 오류 점검에서 뺀다. */
  slow?: boolean;
}

export const FAMILIES: Record<FamilyId, Family> = {
  'hard-techno': { id: 'hard-techno', label: '하드 테크노·하드스타일', bpm: [140, 180] },
  dnb: { id: 'dnb', label: '드럼앤베이스', bpm: [160, 180] },
  dubstep: { id: 'dubstep', label: '덥스텝', bpm: [135, 150] },
  trance: { id: 'trance', label: '트랜스', bpm: [125, 145] },
  psytrance: { id: 'psytrance', label: '사이트랜스', bpm: [135, 150] },
  techno: { id: 'techno', label: '테크노', bpm: [120, 150] },
  'tech-house': { id: 'tech-house', label: '테크 하우스', bpm: [118, 132] },
  'deep-house': { id: 'deep-house', label: '딥 하우스', bpm: [110, 128] },
  'afro-house': { id: 'afro-house', label: '아프로 하우스', bpm: [110, 128] },
  house: { id: 'house', label: '하우스', bpm: [110, 132] },
  garage: { id: 'garage', label: 'UK 개러지', bpm: [125, 140] },
  breaks: { id: 'breaks', label: '브레이크비트', bpm: [115, 140] },
  disco: { id: 'disco', label: '디스코·펑크', bpm: [100, 130] },
  amapiano: { id: 'amapiano', label: '아마피아노', bpm: [105, 120] },
  reggaeton: { id: 'reggaeton', label: '레게톤·라틴', bpm: [85, 105] },
  'hip-hop': { id: 'hip-hop', label: '힙합·R&B', bpm: [70, 115] },
  downtempo: { id: 'downtempo', label: '다운템포·칠', bpm: [60, 120], slow: true },
  ambient: { id: 'ambient', label: '앰비언트·기타', bpm: [40, 140], slow: true },
};

/** 위에서부터 먼저 맞는 것을 쓴다(구체적인 장르가 앞). 정규화한 문자열(소문자, 단어 사이 공백 하나)에 맞춘다. */
const RULES: [RegExp, FamilyId][] = [
  [/\b(hard ?(techno|style|core|dance)|gabber|schranz|frenchcore|uptempo)\b/, 'hard-techno'],
  [/\b(drum (and |n )?bass|dnb|d and b|jungle|neurofunk|liquid funk)\b/, 'dnb'],
  [/\b(dubstep|riddim|brostep)\b/, 'dubstep'],
  [/\b(psy ?trance|psy|goa)\b/, 'psytrance'],
  [/\btrance\b/, 'trance'],
  [/\bdeep tech\b/, 'tech-house'],
  [/\btech ?house\b/, 'tech-house'],
  [/\b(techno|minimal|electro)\b/, 'techno'],
  [/\b(afro ?(house|tech)?|organic house)\b/, 'afro-house'],
  [/\bdeep ?house\b/, 'deep-house'],
  [/\bamapiano\b/, 'amapiano'],
  [/\b(uk )?(speed )?garage\b|\bukg\b|\b2 ?step\b|\bbassline\b/, 'garage'],
  [/\b(breaks|breakbeat|break beat)\b/, 'breaks'],
  [/\b(house|progressive|melodic|jackin|edm|big room|club)\b/, 'house'],
  [/\b(nu ?disco|disco|funk|boogie|indie dance)\b/, 'disco'],
  [/\b(reggaeton|dembow|latin|moombahton)\b/, 'reggaeton'],
  [/\b(hip ?hop|rap|r and b|rnb|trap|drill|grime)\b/, 'hip-hop'],
  [/\b(downtempo|chill( ?out)?|lounge|trip ?hop|lo ?fi|jazz|soul|acoustic|balearic)\b/, 'downtempo'],
  [/\b(ambient|classical|soundtrack|score|experimental|beatless)\b/, 'ambient'],
];

/** 장르 표기를 비교하기 좋게 정리한다. "Tech-House" → "tech house", "Drum & Bass" → "drum and bass" */
export function normalizeGenre(genre: string | undefined): string {
  return (genre ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&|\+/g, ' and ')
    .replace(/['’]n['’]?/g, ' n ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const cache = new Map<string, Family | undefined>();

/** 장르 → 장르군. 모르는 장르나 장르가 없으면 undefined. */
export function genreFamily(genre: string | undefined): Family | undefined {
  const g = normalizeGenre(genre);
  if (!g) return undefined;
  if (cache.has(g)) return cache.get(g);
  const hit = RULES.find(([re]) => re.test(g));
  const fam = hit ? FAMILIES[hit[1]] : undefined;
  cache.set(g, fam);
  return fam;
}

export function inBpmRange(bpm: number, fam: Family): boolean {
  return bpm >= fam.bpm[0] && bpm <= fam.bpm[1];
}
