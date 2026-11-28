/**
 * 곡 에너지(1~10). 코멘트에 태그된 값(Mixed In Key의 "Energy 6" 등)을 우선 쓰고,
 * 없으면 장르 기본값 + 같은 장르 안에서 BPM이 빠른지 느린지로 추정한다. 추정값은 표시해서 구분한다.
 */
import type { Track } from '../library/types';

export interface Energy {
  value: number;
  estimated: boolean;
}

/** 위에서부터 먼저 맞는 것을 쓴다(구체적인 장르가 앞). */
const GENRE_BASE: [RegExp, number][] = [
  [/hard ?(techno|style|core|dance)|gabber|schranz|frenchcore/, 9],
  [/drum ?(&|and|n)? ?bass|\bdnb\b|d ?& ?b|jungle|neuro|dubstep|riddim/, 8],
  [/psy|peak ?time|big ?room|hard ?house|bass ?house|bassline/, 8],
  [/tech ?house|techno|trance|break(s|beat)|electro\b|uk ?garage|speed ?garage|\bgarage\b/, 7],
  [/deep ?house|organic|deep ?tech/, 5],
  [/house|progressive|melodic|afro|jackin|club|edm|dance/, 6],
  [/disco|funk|minimal|indie|pop|amapiano|latin|reggaeton|baile|dancehall/, 5],
  [/hip ?hop|rap|r ?& ?b|rnb|soul|reggae|\bdub\b|lo ?fi|trap|drill/, 4],
  [/downtempo|chill|lounge|trip ?hop|jazz|acoustic|balearic|electronica/, 3],
  [/ambient|classical|soundtrack|score|experimental/, 2],
];

function bpmBase(bpm: number): number {
  if (bpm < 100) return 4;
  if (bpm < 118) return 5;
  if (bpm < 126) return 6;
  if (bpm < 134) return 7;
  return 8;
}

// 추정값은 소수 한 자리까지 둔다. 정수로 자르면 같은 장르 안의 BPM 차이가 사라져서
// Set builder가 곡선을 섬세하게 따라가지 못한다. 화면에는 반올림해서 보여준다.
const clamp = (x: number) => Math.max(1, Math.min(10, Math.round(x * 10) / 10));

/** 화면 표시용(정수) */
export const energyLabel = (e: Energy) => `${e.estimated ? '~' : ''}${Math.round(e.value)}`;

/** 라이브러리 전체의 에너지를 한 번에 계산한다(장르별 BPM 중앙값이 필요해서). */
export function computeEnergies(tracks: Track[]): Map<string, Energy> {
  const byGenre = new Map<string, number[]>();
  for (const t of tracks) {
    const g = (t.genre ?? '').toLowerCase().trim();
    if (g && t.bpm) (byGenre.get(g) ?? byGenre.set(g, []).get(g)!).push(t.bpm);
  }
  const median = new Map<string, number>();
  for (const [g, list] of byGenre) {
    list.sort((a, b) => a - b);
    median.set(g, list[Math.floor(list.length / 2)]);
  }

  const out = new Map<string, Energy>();
  for (const t of tracks) {
    if (t.energy) {
      out.set(t.id, { value: t.energy, estimated: false });
      continue;
    }
    const g = (t.genre ?? '').toLowerCase().trim();
    const hit = g ? GENRE_BASE.find(([re]) => re.test(g)) : undefined;
    let e = hit ? hit[1] : t.bpm ? bpmBase(t.bpm) : 5;
    const m = median.get(g);
    // 같은 장르 안에서 4 BPM 빠를 때마다 +1 (최대 ±1.5)
    if (m && t.bpm && Math.abs(t.bpm - m) < 25) e += Math.max(-1.5, Math.min(1.5, (t.bpm - m) / 4));
    const name = `${t.title} ${t.mix ?? ''}`.toLowerCase();
    if (/\b(dub|ambient|beatless|acapella|intro|chill)\b/.test(name)) e -= 1;
    if (/\b(peak|rave|vip|anthem|hard|festival)\b/.test(name)) e += 0.5;
    out.set(t.id, { value: clamp(e), estimated: true });
  }
  return out;
}
