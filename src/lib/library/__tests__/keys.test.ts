import { describe, expect, it } from 'vitest';
import { camelotFromText, camelotFromTraktorValue, camelotToNoteName, energyFromText, toCamelot } from '../keys';

describe('toCamelot', () => {
  it.each([
    ['8A', '8A'],
    ['08a', '8A'],
    ['12 B', '12B'],
    ['Am', '8A'],
    ['A minor', '8A'],
    ['C', '8B'],
    ['C Major', '8B'],
    ['F#m', '11A'],
    ['G♯m', '1A'],
    ['Abm', '1A'],
    ['Bbm', '3A'],
    ['bbm', '3A'],
    ['Bm', '10A'],
    ['B', '1B'],
    ['Ebmaj', '5B'],
    ['Db', '3B'],
    ['Cm', '5A'],
    ['Gm', '6A'],
    ['Dm', '7A'],
    ['Em', '9A'],
    ['1m', '8A'],
    ['1d', '8B'],
    ['6m', '1A'],
    ['12d', '7B'],
  ])('%s → %s', (raw, want) => {
    expect(toCamelot(raw)).toBe(want);
  });

  it.each(['', '  ', 'o', '13A', 'H', 'Am/C', undefined])('해석 불가: %s', (raw) => {
    expect(toCamelot(raw as string | undefined)).toBeUndefined();
  });
});

describe('Traktor MUSICAL_KEY', () => {
  it('장조 0~11, 단조 12~23', () => {
    expect(camelotFromTraktorValue(0)).toBe('8B'); // C
    expect(camelotFromTraktorValue(3)).toBe('5B'); // Eb
    expect(camelotFromTraktorValue(12)).toBe('5A'); // Cm
    expect(camelotFromTraktorValue(21)).toBe('8A'); // Am
    expect(camelotFromTraktorValue(23)).toBe('10A'); // Bm
    expect(camelotFromTraktorValue(24)).toBeUndefined();
  });
});

describe('텍스트에서 추출', () => {
  it('Mixed In Key 코멘트', () => {
    expect(camelotFromText('8A - Energy 6')).toBe('8A');
    expect(energyFromText('8A - Energy 6')).toBe(6);
    expect(energyFromText('energy: 10')).toBe(10);
    expect(camelotFromText('Track 128A remix')).toBeUndefined();
    expect(energyFromText('no tags')).toBeUndefined();
  });

  it('Camelot → 음이름', () => {
    expect(camelotToNoteName('8A')).toBe('Am');
    expect(camelotToNoteName('3B')).toBe('Db');
    expect(camelotToNoteName('11A')).toBe('F#m');
  });
});
