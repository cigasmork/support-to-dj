import { describe, expect, it } from 'vitest';
import { parseLibraryFiles } from '../../library';
import { sampleRekordboxXml } from '../../library/sample';
import type { Track } from '../../library/types';
import { buildIndex, fold, matchItem, matchList, missingText, parseList, splitMix } from '../index';

const t = (id: string, artist: string, title: string, p: Partial<Track> = {}): Track => ({ id, artist, title, cues: [], beatgrid: [], ...p });

describe('목록 읽기', () => {
  it('M3U 경로가 유일하게 일치하면 버전 텍스트보다 우선한다', () => {
    const item = parseList('#EXTM3U\n#EXTINF:300,Artist - Song (Remix)\nC:\\Music\\song.mp3\n')[0];
    const exact = t('one', 'Artist', 'Song', { location: 'C:/Music/song.mp3' });
    expect(matchItem(buildIndex([exact]), item)).toMatchObject({ status: 'exact', candidates: [{ track: { id: 'one' } }] });
    const duplicate = t('two', 'Other', 'Different', { location: 'C:/Music/song.mp3' });
    expect(matchItem(buildIndex([exact, duplicate]), item).candidates[0]?.track.id).not.toBe('two');
  });
  it('번호·시각·레이블·믹스를 떼어 낸다', () => {
    const items = parseList(
      [
        '1. Daft Punk - One More Time',
        '[00:12:30] Bicep – Glue (Extended Mix) [Ninja Tune]',
        '03) Fred again.. — Delilah (pull me out of this)',
        '   ',
        'Strings of Life by Rhythim Is Rhythim',
        'Ben Böhmer - Breathing - Original Mix',
        'ID - ID',
        '12 Bonobo - Kerala 4:52',
      ].join('\n'),
    );
    expect(items.map((i) => [i.artist, i.title, i.mix ?? ''])).toEqual([
      ['Daft Punk', 'One More Time', ''],
      ['Bicep', 'Glue', 'Extended Mix'],
      ['Fred again..', 'Delilah (pull me out of this)', ''],
      ['Rhythim Is Rhythim', 'Strings of Life', ''],
      ['Ben Böhmer', 'Breathing', 'Original Mix'],
      ['ID', 'ID', ''],
      ['Bonobo', 'Kerala', ''],
    ]);
    expect(items[5].unknown).toBe(true);
    expect(items.map((i) => i.line)).toEqual([1, 2, 3, 5, 6, 7, 8]);
  });

  it('m3u는 #EXTINF만 쓰고 경로 줄은 건너뛴다', () => {
    const items = parseList('#EXTM3U\n#PLAYLIST:x\n#EXTINF:302,Bicep - Glue\n/Users/me/Bicep - Glue.mp3\nC:\\M\\a.flac\n');
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ artist: 'Bicep', title: 'Glue', line: 3 });
  });

  it('CSV·TSV는 아티스트·제목 열을 찾는다', () => {
    const csv = parseList('Track Name,Artist Name(s),x\n"Glue, Pt. 2",Bicep,1\n');
    // 열 이름이 정확히 맞지 않으면 CSV로 보지 않고 일반 줄로 읽는다
    expect(csv[0].raw).toBe('Track Name,Artist Name(s),x');
    const ok = parseList('Title,Artist,Mix\n"Glue, Pt. 2",Bicep,Extended Mix\nKerala,Bonobo,\n');
    expect(ok.map((i) => [i.artist, i.title, i.mix])).toEqual([
      ['Bicep', 'Glue, Pt. 2', 'Extended Mix'],
      ['Bonobo', 'Kerala', undefined],
    ]);
    const tsv = parseList('아티스트\t제목\n잔나비\t주저하는 연인들을 위해\n');
    expect(tsv[0]).toMatchObject({ artist: '잔나비', title: '주저하는 연인들을 위해' });
  });

  it('믹스 이름 분리와 글자 접기', () => {
    expect(splitMix('Glue (Bicep Remix)')).toEqual({ title: 'Glue', mix: 'Bicep Remix' });
    expect(splitMix('Delilah (pull me out of this)')).toEqual({ title: 'Delilah (pull me out of this)' });
    expect(fold('Röyksopp & Robyn — Do It Again!')).toBe('royksopp and robyn do it again');
    expect(fold('잔나비')).toBe('잔나비');
  });
});

describe('매칭', () => {
  const lib = [
    t('1', 'Bicep', 'Glue', { mix: 'Original Mix', bitrateKbps: 320, fileType: 'mp3' }),
    t('2', 'Bicep', 'Glue', { mix: 'Hammer Remix', remixer: 'Hammer', fileType: 'mp3' }),
    t('3', 'Röyksopp & Robyn', 'Do It Again', { fileType: 'flac' }),
    t('4', 'Fred again.., Swedish House Mafia', 'Turn On The Lights again..', { fileType: 'mp3' }),
    t('5', 'Daft Punk', 'One More Time', { mix: 'Extended Mix', fileType: 'mp3' }),
    t('6', 'Peggy Gou', 'Starry Night', { fileType: 'wav' }),
    t('7', '잔나비', '주저하는 연인들을 위해', { fileType: 'mp3' }),
  ];
  const idx = buildIndex(lib);
  const m = (line: string) => {
    const r = matchItem(idx, parseList(line)[0]);
    return { ...r, top: r.candidates[0]?.track.id };
  };

  it('표기가 달라도 같은 곡을 찾는다', () => {
    expect(m('Royksopp and Robyn - Do it again')).toMatchObject({ status: 'exact', top: '3' });
    expect(m('Swedish House Mafia & Fred again.. - Turn on the Lights again (feat. Future)')).toMatchObject({ status: 'exact', top: '4' });
    expect(m('잔나비 - 주저하는 연인들을 위해')).toMatchObject({ status: 'exact', top: '7' });
  });

  it('원곡·익스텐디드는 같은 버전으로 본다', () => {
    expect(m('Daft Punk - One More Time (Radio Edit)')).toMatchObject({ status: 'exact', top: '5' });
    expect(m('Bicep - Glue')).toMatchObject({ status: 'exact', top: '1' });
  });

  it('리믹스를 찾으면 그 리믹스가 1순위, 없으면 다른 버전', () => {
    expect(m('Bicep - Glue (Hammer Remix)')).toMatchObject({ status: 'exact', top: '2' });
    const r = m('Bicep - Glue (Four Tet Remix)');
    expect(r.status).toBe('version');
    expect(r.candidates.map((c) => c.track.id).sort()).toEqual(['1', '2']);
  });

  it('제목·아티스트 순서가 뒤바뀌거나 오타가 있어도', () => {
    expect(m('Starry Night - Peggy Gou')).toMatchObject({ status: 'exact', top: '6' });
    const typo = m('Pegy Gou - Stary Night');
    expect(typo.candidates[0].track.id).toBe('6');
    expect(['exact', 'likely']).toContain(typo.status);
  });

  it('아티스트가 다르면 같은 제목이어도 "있음"이 아니다', () => {
    const r = m('Kerri Chandler - Glue');
    expect(r.status).not.toBe('exact');
  });

  it('없는 곡, ID 곡', () => {
    expect(m('Bonobo - Kerala').status).toBe('missing');
    expect(m('ID - ID').status).toBe('unknown');
    const res = matchList(idx, parseList('Bonobo - Kerala (Dixon Edit)\nBicep - Glue\nFloating Points - Silhouettes'));
    expect(missingText(res)).toBe('Bonobo - Kerala (Dixon Edit)\nFloating Points - Silhouettes');
  });

  it('아티스트 없이 제목만이면 "확인 필요"까지만', () => {
    expect(m('Starry Night').status).toBe('likely');
  });
});

describe('예시 라이브러리와 성능', () => {
  it('라이브러리에서 뽑은 목록은 모두 찾는다', () => {
    const lib = parseLibraryFiles([{ name: 's.xml', bytes: new TextEncoder().encode(sampleRekordboxXml()) }]);
    const idx = buildIndex(lib.tracks);
    const picks = lib.tracks.filter((_, i) => i % 9 === 0);
    const text = picks.map((p, i) => `${i + 1}. ${p.artist.toUpperCase()} – ${p.title}`).join('\n');
    const res = matchList(idx, parseList(text));
    for (let i = 0; i < picks.length; i++) {
      const r = res[i];
      expect(r.status, r.item.raw).not.toBe('missing');
      // 같은 아티스트·제목의 다른 파일(중복)을 골랐을 수는 있다
      // (feat. 표기만 다른 같은 곡도 같은 곡으로 본다)
      const key = (x: Track) => `${fold(x.artist)}|${fold(x.title).replace(/ feat .*$/, '')}`;
      expect(key(r.candidates[0].track)).toBe(key(picks[i]));
    }
  });

  it('2만 곡 라이브러리에 200줄 목록이 1초 안에', () => {
    const lib = parseLibraryFiles([{ name: 's.xml', bytes: new TextEncoder().encode(sampleRekordboxXml(20000)) }]);
    const t0 = performance.now();
    const idx = buildIndex(lib.tracks);
    const lines = Array.from({ length: 200 }, (_, i) => {
      const p = lib.tracks[(i * 97) % lib.tracks.length];
      return i % 4 === 3 ? `Nobody Known - Song ${i}` : `${p.artist} - ${p.title}`;
    });
    const res = matchList(idx, parseList(lines.join('\n')));
    const ms = performance.now() - t0;
    expect(res).toHaveLength(200);
    expect(ms).toBeLessThan(1000);
  });
});
