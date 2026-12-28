import { describe, expect, it } from 'vitest';
import { parseLibraryFiles } from '../../library';
import type { Track } from '../../library/types';
import {
  applyChanges,
  changesToCsv,
  cleanComment,
  familyMap,
  fixFeat,
  fixMojibake,
  fixSpace,
  genreRows,
  isAllCaps,
  remixerFromMix,
  RULE_ORDER,
  RULES,
  splitArtistTitle,
  splitMixFromTitle,
  stripNumber,
  stripPromo,
  tidyLibrary,
  tidyToRekordboxXml,
  tidyTrack,
  titleCase,
  type TidyRule,
} from '../index';

const t = (id: string, p: Partial<Track> = {}): Track => ({ id, title: 'Glue', artist: 'Bicep', cues: [], beatgrid: [], location: `/m/${id}.mp3`, ...p });
const defaults = new Set(RULE_ORDER.filter((r) => RULES[r].on));
const all = new Set<TidyRule>(RULE_ORDER);

describe('글자 규칙', () => {
  it('공백', () => {
    expect(fixSpace('  Glue  (Extended  Mix ) ​')).toBe('Glue (Extended Mix)');
  });

  it('홍보 문구·URL', () => {
    expect(stripPromo('Glue (Free Download)')).toBe('Glue');
    expect(stripPromo('Glue [OUT NOW on Ninja Tune]')).toBe('Glue');
    expect(stripPromo('Glue (www.promo-dl.net)')).toBe('Glue');
    expect(stripPromo('Glue - Free DL')).toBe('Glue');
    expect(stripPromo('Glue (beatfreak.ru)')).toBe('Glue');
    expect(stripPromo('Glue (Extended Mix)')).toBe('Glue (Extended Mix)');
    expect(stripPromo('Exclusive Love')).toBe('Exclusive Love');
    expect(cleanComment('Purchased at Beatport.com')).toBe('');
    expect(cleanComment('https://soundcloud.com/x')).toBe('');
    expect(cleanComment('8A - Energy 6 - bought on beatport.com')).toBe('8A - Energy 6 - bought on beatport.com');
    expect(cleanComment('great opener')).toBe('great opener');
  });

  it('트랙 번호: 구분자가 있을 때만', () => {
    expect(stripNumber('01 - Glue')).toBe('Glue');
    expect(stripNumber('03. Glue')).toBe('Glue');
    expect(stripNumber('A1) Glue')).toBe('Glue');
    expect(stripNumber('12_Glue')).toBe('Glue');
    expect(stripNumber('99 Problems')).toBe('99 Problems');
    expect(stripNumber('1-800 Contacts')).toBe('1-800 Contacts');
    expect(stripNumber('7 Seconds')).toBe('7 Seconds');
  });

  it('제목에 들어간 아티스트', () => {
    expect(splitArtistTitle('Bicep', 'Bicep - Glue')).toEqual({ artist: 'Bicep', title: 'Glue' });
    expect(splitArtistTitle('BICEP', 'bicep – Glue')).toEqual({ artist: 'BICEP', title: 'Glue' });
    expect(splitArtistTitle('', 'Bicep - Glue')).toEqual({ artist: 'Bicep', title: 'Glue' });
    expect(splitArtistTitle('Bicep', 'Glue - Extended')).toEqual({ artist: 'Bicep', title: 'Glue - Extended' });
  });

  it('feat. 표기', () => {
    expect(fixFeat('Glue ft Siv')).toBe('Glue feat. Siv');
    expect(fixFeat('Glue (Ft. Siv)')).toBe('Glue (feat. Siv)');
    expect(fixFeat('Glue featuring Siv')).toBe('Glue feat. Siv');
    expect(fixFeat('Glue (feat. Siv)')).toBe('Glue (feat. Siv)');
    expect(fixFeat('Left Feather')).toBe('Left Feather');
  });

  it('전부 대문자 → 제목 표기, 약어는 유지', () => {
    expect(isAllCaps('VELVET HORIZON')).toBe(true);
    expect(isAllCaps('DJ')).toBe(false);
    expect(isAllCaps('deadmau5')).toBe(false);
    expect(titleCase('VELVET HORIZON (EXTENDED MIX)')).toBe('Velvet Horizon (Extended Mix)');
    expect(titleCase('DJ KOZE - LOVE IN THE UK (VIP MIX)')).toBe('DJ Koze - Love in the UK (VIP Mix)');
    expect(titleCase('THE SOUND OF R&B FEAT. SIV')).toBe('The Sound of R&B feat. Siv');
  });

  it('깨진 글자', () => {
    expect(fixMojibake('CafÃ© Lights')).toBe('Café Lights');
    expect(fixMojibake('RÃ¶yksopp')).toBe('Röyksopp');
    expect(fixMojibake('Donâ€™t Stop')).toBe('Don’t Stop');
    expect(fixMojibake('Café')).toBe('Café');
    expect(fixMojibake('잔나비')).toBe('잔나비');
  });

  it('믹스·리믹서 분리', () => {
    expect(splitMixFromTitle('Glue (Extended Mix)')).toEqual({ title: 'Glue', mix: 'Extended Mix' });
    expect(splitMixFromTitle('Glue (Four Tet Remix)')).toEqual({ title: 'Glue', mix: 'Four Tet Remix' });
    expect(splitMixFromTitle('Delilah (pull me out of this)')).toEqual({ title: 'Delilah (pull me out of this)' });
    expect(remixerFromMix('Four Tet Remix')).toBe('Four Tet');
    expect(remixerFromMix('Extended Mix')).toBeUndefined();
    expect(remixerFromMix('Dub')).toBeUndefined();
  });
});

describe('장르 표', () => {
  const tracks = [
    t('1', { genre: 'Tech House' }),
    t('2', { genre: 'Tech House' }),
    t('3', { genre: 'tech-house' }),
    t('4', { genre: 'TECH HOUSE ' }),
    t('5', { genre: 'TECHNO' }),
    t('6', { genre: 'Minimal' }),
  ];
  const rows = genreRows(tracks);
  it('같은 묶음은 가장 많이 쓴 표기로, 전부 대문자면 제목 표기로', () => {
    const m = new Map(rows.map((r) => [r.raw, r.suggested]));
    expect(m.get('tech-house')).toBe('Tech House');
    expect(m.get('TECH HOUSE')).toBe('Tech House');
    expect(m.get('TECHNO')).toBe('Techno');
    expect(m.get('Minimal')).toBe('Minimal');
    expect(rows.find((r) => r.raw === 'TECH HOUSE')!.count).toBe(1);
  });
  it('장르군 대표 이름으로 묶기', () => {
    const fm = familyMap(rows);
    expect(fm.get('Minimal')).toBe('Techno');
    expect(fm.get('tech-house')).toBe('Tech House');
  });
});

describe('곡 단위', () => {
  it('사용자 대괄호와 짧은 예명을 보존한다', () => {
    for (const artist of ['[OPEN] CL', '[OPEN] T.I', 'T.I', 'CL']) {
      const changes = tidyTrack(t('1', { artist, title: 'Track' }), { rules: new Set(['caps']), genreMap: new Map() });
      expect(changes.find(c => c.field === 'artist')).toBeUndefined();
    }
  });
  it('여러 규칙이 한 칸에 겹쳐도 한 번의 변경으로', () => {
    const c = tidyTrack(t('1', { artist: 'BICEP', title: '01 - BICEP - GLUE FT SIV (Free Download)', genre: 'tech-house', comment: 'Purchased at Beatport.com' }), {
      rules: defaults,
      genreMap: new Map([['tech-house', 'Tech House']]),
    });
    const by = Object.fromEntries(c.map((x) => [x.field, x]));
    expect(by.title).toMatchObject({ to: 'Glue feat. Siv', rules: ['promo', 'number', 'artistInTitle', 'feat', 'caps'] });
    expect(by.artist).toMatchObject({ to: 'Bicep', rules: ['caps'] });
    expect(by.genre).toMatchObject({ to: 'Tech House', rules: ['genre'] });
    expect(by.comment).toMatchObject({ to: '', rules: ['promo'] });
  });

  it('믹스·리믹서는 켰을 때만, 믹스 칸이 비어 있을 때만', () => {
    const tr = t('1', { title: 'Glue (Four Tet Remix)' });
    expect(tidyTrack(tr, { rules: defaults, genreMap: new Map() })).toEqual([]);
    const c = tidyTrack(tr, { rules: all, genreMap: new Map() });
    expect(c.map((x) => [x.field, x.to])).toEqual([
      ['title', 'Glue'],
      ['mix', 'Four Tet Remix'],
      ['remixer', 'Four Tet'],
    ]);
    // 믹스 칸에 이미 같은 내용이 있으면 제목에서만 뗀다
    const dup = tidyTrack(t('2', { title: 'Glue (Original Mix)', mix: 'Original Mix' }), { rules: all, genreMap: new Map() });
    expect(dup.map((x) => [x.field, x.to])).toEqual([['title', 'Glue']]);
    // 다른 믹스가 적혀 있으면 건드리지 않는다
    expect(tidyTrack(t('3', { title: 'Glue (Dub)', mix: 'Extended Mix' }), { rules: all, genreMap: new Map() })).toEqual([]);
  });

  it('깨끗한 곡은 변경 없음', () => {
    expect(tidyTrack(t('1', { genre: 'Techno', comment: '8A - Energy 7' }), { rules: all, genreMap: new Map([['Techno', 'Techno']]) })).toEqual([]);
  });

  it('적용, Rekordbox XML, CSV', () => {
    const tracks = [t('1', { title: '01 - Glue', genre: 'tech-house' }), t('2', { title: 'Clean' })];
    const changes = tidyLibrary(tracks, { rules: defaults, genreMap: new Map([['tech-house', 'Tech House']]) });
    expect(changes).toHaveLength(2);
    expect(applyChanges(tracks[0], changes)).toMatchObject({ title: 'Glue', genre: 'Tech House' });
    const x = tidyToRekordboxXml(tracks, changes, 'rekordbox');
    const back = parseLibraryFiles([{ name: 'o.xml', bytes: new TextEncoder().encode(x.text) }]);
    expect(back.tracks).toHaveLength(1);
    expect(back.tracks[0]).toMatchObject({ title: 'Glue', genre: 'Tech House', location: '/m/1.mp3' });
    expect(back.playlists[0]).toMatchObject({ name: '태그 정리', path: ['Crate reader'] });
    const csv = changesToCsv(tracks, changes);
    expect(csv.startsWith('﻿파일,')).toBe(true);
    expect(csv).toContain('"/m/1.mp3","Bicep","01 - Glue","제목","01 - Glue","Glue","제목 앞 트랙 번호"');
  });
});
