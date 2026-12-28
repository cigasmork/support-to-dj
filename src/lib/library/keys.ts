/**
 * 음악 키 표기 변환. 모든 결과는 Camelot 표기(1A~12B)로 통일한다.
 * A = 단조(minor), B = 장조(major).
 */

const NOTE_PC: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** 장조 Camelot 번호를 음높이 클래스(C=0 … B=11) 순서로. C=8B, G=9B … */
const MAJOR_NUMBER_BY_PC = [8, 3, 10, 5, 12, 7, 2, 9, 4, 11, 6, 1];

const MAJOR_NAME = ['', 'B', 'F#', 'Db', 'Ab', 'Eb', 'Bb', 'F', 'C', 'G', 'D', 'A', 'E'];
const MINOR_NAME = ['', 'Abm', 'Ebm', 'Bbm', 'Fm', 'Cm', 'Gm', 'Dm', 'Am', 'Em', 'Bm', 'F#m', 'Dbm'];

/** 음높이 클래스(0~11)와 장/단조로 Camelot 코드를 만든다. */
export function camelotFromPitchClass(pc: number, minor: boolean): string {
  const p = ((pc % 12) + 12) % 12;
  // 단조는 나란한조(relative major, 단3도 위)와 같은 번호를 쓴다. Am(8A) ↔ C(8B)
  const n = minor ? MAJOR_NUMBER_BY_PC[(p + 3) % 12] : MAJOR_NUMBER_BY_PC[p];
  return `${n}${minor ? 'A' : 'B'}`;
}

const MINOR_SUFFIX = new Set(['m', 'min', 'minor', 'Min', 'Minor', 'MIN', 'MINOR']);

/**
 * 키 문자열을 Camelot으로 바꾼다. 다음 표기를 지원한다.
 * - Camelot: "8A", "08a", "12 B"
 * - Open Key(Traktor): "1m", "6d"
 * - 음이름: "Am", "F#m", "Bbm", "Ebmaj", "A minor", "C Major", "G♯m"
 * 해석할 수 없으면 undefined.
 */
export function toCamelot(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  let t = raw.trim();
  if (!t) return undefined;

  let m = /^0?(1[0-2]|[1-9])\s*([AB])$/i.exec(t);
  if (m) return `${Number(m[1])}${m[2].toUpperCase()}`;

  // "8A (Am)", "8A - Am", "8A/Am"처럼 두 표기를 함께 적은 것: 앞쪽 Camelot을 쓴다
  m = /^0?(1[0-2]|[1-9])\s*([AB])\s*(?:\(([^)]*)\)|[-/]\s*(.+))$/i.exec(t);
  if (m) return `${Number(m[1])}${m[2].toUpperCase()}`;

  m = /^0?(1[0-2]|[1-9])\s*([dm])$/i.exec(t);
  if (m) {
    // Open Key 1d = C장조 = Camelot 8B. 번호가 7칸 밀려 있다.
    const n = ((Number(m[1]) + 6) % 12) + 1;
    return `${n}${m[2].toLowerCase() === 'm' ? 'A' : 'B'}`;
  }

  t = t.replace(/♯/g, '#').replace(/♭/g, 'b');
  m = /^([A-Ga-g])\s*(#|b|sharp|flat|Sharp|Flat)?\s*(m|min|minor|Min|Minor|MIN|MINOR|maj|major|Maj|Major|MAJ|MAJOR|M)?$/.exec(t);
  if (m) {
    let pc = NOTE_PC[m[1].toUpperCase()];
    const acc = m[2]?.toLowerCase();
    if (acc === '#' || acc === 'sharp') pc += 1;
    else if (acc === 'b' || acc === 'flat') pc -= 1;
    const minor = m[3] !== undefined && MINOR_SUFFIX.has(m[3]);
    return camelotFromPitchClass(pc, minor);
  }
  return undefined;
}

/** Traktor MUSICAL_KEY VALUE(0~11 장조 C…B, 12~23 단조 Cm…Bm)를 Camelot으로. */
export function camelotFromTraktorValue(v: number | undefined): string | undefined {
  if (v === undefined || !Number.isInteger(v) || v < 0 || v > 23) return undefined;
  return v < 12 ? camelotFromPitchClass(v, false) : camelotFromPitchClass(v - 12, true);
}

/** "8A" → { number: 8, minor: true } */
export function parseCamelot(c: string | undefined): { number: number; minor: boolean } | undefined {
  if (!c) return undefined;
  const m = /^(1[0-2]|[1-9])([AB])$/.exec(c);
  if (!m) return undefined;
  return { number: Number(m[1]), minor: m[2] === 'A' };
}

/** Camelot → 음이름 표기. "8A" → "Am", "3B" → "Db" */
export function camelotToNoteName(c: string | undefined): string | undefined {
  const p = parseCamelot(c);
  if (!p) return undefined;
  return p.minor ? MINOR_NAME[p.number] : MAJOR_NAME[p.number];
}

/** 파일 태그에 쓰는 키 표기. "8A" → "8A (Am)". Camelot이 아니면 undefined */
export function keyTagValue(c: string | undefined): string | undefined {
  const name = camelotToNoteName(c);
  return name ? `${c} (${name})` : undefined;
}

/**
 * 자유 텍스트(코멘트 등)에서 Camelot 코드를 찾는다. Mixed In Key가 "8A - Energy 6" 같은 형식으로 적는다.
 * 키 필드가 없을 때만 대체 수단으로 쓴다.
 */
export function camelotFromText(s: string | undefined): string | undefined {
  if (!s) return undefined;
  const m = /(?:^|[^0-9A-Za-z])0?(1[0-2]|[1-9])\s?([AB])(?![0-9A-Za-z])/.exec(s);
  return m ? `${Number(m[1])}${m[2]}` : undefined;
}

/** "Energy 6", "energy: 7" 형태의 에너지 태그(1~10). */
export function energyFromText(s: string | undefined): number | undefined {
  if (!s) return undefined;
  const m = /\benergy\s*[-:=]?\s*(10|[1-9])\b/i.exec(s);
  return m ? Number(m[1]) : undefined;
}
