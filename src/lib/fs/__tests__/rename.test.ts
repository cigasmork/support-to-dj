import { describe, expect, it } from 'vitest';
import { cleanName, readNameInfo, renderName, type NameInfo } from '../rename';

const info: NameInfo = { name: '01 track', artist: 'Bicep', title: 'Glue', camelot: '8A', bpm: 129.96, energy: 7 };

describe('renderName', () => {
  it('토큰을 채우고 확장자는 그대로', () => {
    expect(renderName('{artist} - {title}', info, '.mp3')).toEqual({ name: 'Bicep - Glue.mp3' });
    expect(renderName('{camelot} {key} {bpm} E{energy} {name}', info, '.flac')).toEqual({ name: '8A Am 130 E7 01 track.flac' });
  });

  it('필수 값이 없으면 막고, <...> 구간은 비면 뺀다', () => {
    const noKey = { ...info, camelot: undefined };
    expect(renderName('{artist} - {title} ({camelot})', noKey, '.mp3')).toEqual({ missing: ['camelot'] });
    expect(renderName('{artist} - {title}< ({camelot})>', noKey, '.mp3')).toEqual({ name: 'Bicep - Glue.mp3' });
    expect(renderName('{artist} - {title}< ({camelot})>', info, '.mp3')).toEqual({ name: 'Bicep - Glue (8A).mp3' });
  });

  it('규칙 오류를 알려 준다', () => {
    expect(renderName('{artst}', info, '.mp3')).toHaveProperty('error');
    expect(renderName('{artist} <{bpm}', info, '.mp3')).toHaveProperty('error');
    expect(renderName('< {bpm}>', { name: 'x' }, '.mp3')).toHaveProperty('error'); // 비어 버림
  });

  it('파일 이름에 못 쓰는 문자를 바꾸고 너무 길면 자른다', () => {
    expect(cleanName(' AC/DC: Live? "Best" * ')).toBe("AC-DC - Live 'Best'");
    expect(renderName('{artist} - {title}', { ...info, artist: 'A/B', title: 'Why?.' }, '.mp3')).toEqual({ name: 'A-B - Why.mp3' });
    const long = renderName('{title}', { ...info, title: '가'.repeat(200) }, '.mp3');
    expect('name' in long && new TextEncoder().encode(long.name).length).toBeLessThanOrEqual(240);
    expect('name' in long && long.name.endsWith('.mp3')).toBe(true);
  });

  it('태그 값 안의 {…}는 다시 바꾸지 않는다', () => {
    expect(renderName('{title}', { ...info, title: '{artist}' }, '.mp3')).toEqual({ name: '{artist}.mp3' });
  });
});

/** ID3v2.3 태그(Latin-1 텍스트 프레임) */
function id3(frames: Record<string, string>): Uint8Array {
  const parts: number[] = [];
  for (const [id, v] of Object.entries(frames)) {
    const body = [0, ...[...v].map((c) => c.charCodeAt(0))];
    parts.push(...[...id].map((c) => c.charCodeAt(0)), 0, 0, (body.length >> 8) & 255, body.length & 255, 0, 0, ...body);
  }
  const n = parts.length;
  return new Uint8Array([73, 68, 51, 3, 0, 0, (n >> 21) & 127, (n >> 14) & 127, (n >> 7) & 127, n & 127, ...parts]);
}

describe('readNameInfo', () => {
  const frames = { TPE1: 'Bicep', TIT2: 'Glue', TKEY: '8A (Am)', TBPM: '130' };
  it('MP3 앞쪽 ID3에서 읽는다', async () => {
    const f = new File([id3(frames) as BlobPart, new Uint8Array([0xff, 0xfb, 0x90, 0, 1, 2, 3]) as BlobPart], 'x.mp3');
    expect(await readNameInfo(f)).toMatchObject({ name: 'x', artist: 'Bicep', title: 'Glue', camelot: '8A', bpm: 130 });
  });

  it('WAV의 id3 청크에서 읽는다(오디오 뒤에 있어도)', async () => {
    const tag = id3({ ...frames, TKEY: 'Am' });
    const data = new Uint8Array(1000);
    const wav = new Uint8Array(12 + 8 + data.length + 8 + tag.length + (tag.length & 1));
    const dv = new DataView(wav.buffer);
    wav.set([82, 73, 70, 70]); dv.setUint32(4, wav.length - 8, true); wav.set([87, 65, 86, 69], 8);
    wav.set([100, 97, 116, 97], 12); dv.setUint32(16, data.length, true);
    const o = 20 + data.length;
    wav.set([105, 100, 51, 32], o); dv.setUint32(o + 4, tag.length, true); wav.set(tag, o + 8);
    expect(await readNameInfo(new File([wav as BlobPart], 'Track.wav'))).toMatchObject({ name: 'Track', artist: 'Bicep', camelot: '8A' });
  });

  it('태그가 없으면 지금 이름만', async () => {
    expect(await readNameInfo(new File([new Uint8Array(20) as BlobPart], 'Some Song.m4a'))).toEqual({ name: 'Some Song', artist: undefined, title: undefined, album: undefined, label: undefined, year: undefined, remixer: undefined, camelot: undefined, bpm: undefined, energy: undefined });
  });
});

describe('라이브러리 경로 잇기', async () => {
  const { matchLibraryTracks, withNewFileName } = await import('../library-paths');
  const t = (id: string, location?: string) => ({ id, title: id, artist: '', cues: [], beatgrid: [], location });
  const tracks = [
    t('1', 'C:\\Users\\me\\Music\\House\\a.mp3'),
    t('2', '/Users/me/Music/b.mp3'),
    t('3', 'D:/Backup/Music/b.mp3'), // 같은 끝 경로가 둘 → 모름
    t('4', '/Volumes/USB/Other/c.mp3'),
    t('5'),
  ];
  it('폴더이름/하위경로로 끝나는 곡을 하나일 때만 잇는다', () => {
    const m = matchLibraryTracks(tracks, 'Music', ['House/a.mp3', 'b.mp3', 'c.mp3']);
    expect([...m].map(([p, x]) => [p, x.id])).toEqual([['House/a.mp3', '1']]);
    expect(matchLibraryTracks(tracks, 'music', ['house/A.MP3']).size).toBe(1); // 대소문자 무시
  });
  it('파일 이름만 바꾸고 구분자는 그대로 둔다', () => {
    expect(withNewFileName(tracks[0], 'Bicep - Glue.mp3').location).toBe('C:\\Users\\me\\Music\\House\\Bicep - Glue.mp3');
    expect(withNewFileName(tracks[1], 'x.mp3').location).toBe('/Users/me/Music/x.mp3');
  });
});
