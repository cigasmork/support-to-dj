import { describe, expect, it } from 'vitest';
import type { Track } from '../../library/types';
import type { DirHandleLike, FolderEntry } from '../folder';
import { autoPicks, guessPrefix, locationFor, orphanTrack, reconcile, suggestRelinks } from '../reconcile';
import type { NameInfo } from '../rename';

const parent = { kind: 'directory', name: 'Music' } as unknown as DirHandleLike;
const entry = (path: string, size = 100): FolderEntry => {
  const name = path.split('/').pop()!;
  return { path, name, size, lastModified: 1, parent, handle: { kind: 'file', name, getFile: async () => new File([], name) } };
};
const track = (id: string, location: string | undefined, p: Partial<Track> = {}): Track => ({ id, title: id, artist: '', cues: [], beatgrid: [], location, ...p });

const entries = [
  entry('House/a.mp3'), entry('House/b.mp3'), entry('Techno/c.flac'),
  entry('New/moved.mp3', 555), entry('Bicep - Glue (Extended).mp3', 777), entry('loose.wav', 999),
];
const tracks = [
  track('a', 'C:\\Users\\me\\Music\\House\\a.mp3'),
  track('b', 'C:\\Users\\me\\Music\\House\\B.mp3'), // 대소문자만 다름 → 제자리
  track('c', 'C:\\Users\\me\\Music\\Techno\\c.flac'),
  track('moved', 'C:\\Users\\me\\Music\\Old\\moved.mp3', { fileSizeBytes: 555 }),
  track('glue', 'C:\\Users\\me\\Music\\glue.mp3', { artist: 'Bicep', title: 'Glue (Extended)', fileSizeBytes: 777 }),
  track('gone', 'C:\\Users\\me\\Music\\gone.mp3', { fileSizeBytes: 999 }),
  track('elsewhere', 'D:\\Other\\x.mp3'),
  track('nopath', undefined),
];

describe('guessPrefix', () => {
  it('라이브러리 경로와 폴더 안 경로가 겹치는 앞부분을 찾는다(원래 표기 그대로)', () => {
    expect(guessPrefix(tracks, entries)).toBe('C:\\Users\\me\\Music\\');
    expect(guessPrefix([track('m', '/Users/me/Music/House/a.mp3')], entries)).toBe('/Users/me/Music/');
    expect(guessPrefix([track('x', 'D:\\Other\\x.mp3')], entries)).toBeUndefined();
  });
  it('폴더 위치 + 폴더 안 경로 → 라이브러리 경로', () => {
    expect(locationFor('C:\\Users\\me\\Music\\', 'New/moved.mp3')).toBe('C:\\Users\\me\\Music\\New\\moved.mp3');
    expect(locationFor('/Volumes/USB/Music', 'a b.mp3')).toBe('/Volumes/USB/Music/a b.mp3');
  });
});

describe('reconcile', () => {
  it('제자리·끊긴 곡·고아 파일을 나눈다', () => {
    const r = reconcile(tracks, entries, 'C:\\Users\\me\\Music\\');
    expect(r.under).toBe(6);
    expect(r.ok).toBe(3);
    expect(r.missing.map((t) => t.id)).toEqual(['moved', 'glue', 'gone']);
    expect(r.orphans.map((e) => e.path)).toEqual(['New/moved.mp3', 'Bicep - Glue (Extended).mp3', 'loose.wav']);
  });
});

describe('suggestRelinks', () => {
  const r = reconcile(tracks, entries, 'C:\\Users\\me\\Music\\');
  const infos = new Map<string, NameInfo>([['Bicep - Glue (Extended).mp3', { name: 'Bicep - Glue (Extended)', artist: 'BICEP', title: 'Glue (extended)' }]]);
  const s = suggestRelinks(r.missing, r.orphans, infos);

  it('같은 이름·같은 태그·같은 크기로 후보를 찾는다', () => {
    expect(s.get('moved')).toEqual([{ path: 'New/moved.mp3', why: '같은 파일 이름, 같은 크기', strength: 'strong' }]);
    expect(s.get('glue')).toEqual([{ path: 'Bicep - Glue (Extended).mp3', why: '같은 아티스트·제목·크기, 같은 크기', strength: 'strong' }]);
    expect(s.get('gone')).toEqual([{ path: 'loose.wav', why: '같은 크기', strength: 'weak' }]);
  });

  it('강한 후보가 하나뿐이고 겹치지 않을 때만 자동으로 고른다', () => {
    expect([...autoPicks(s)]).toEqual([['moved', 'New/moved.mp3'], ['glue', 'Bicep - Glue (Extended).mp3']]);
    // 같은 파일이 두 곡의 강한 후보면 고르지 않는다
    const twin = suggestRelinks([track('m1', 'C:/x/moved.mp3'), track('m2', 'C:/y/moved.mp3')], r.orphans, infos);
    expect(autoPicks(twin).size).toBe(0);
  });

  it('고아 파일 → 라이브러리에 넣을 곡', () => {
    const t = orphanTrack(entries[4], 'C:\\Users\\me\\Music\\', infos.get('Bicep - Glue (Extended).mp3'));
    expect(t).toMatchObject({ title: 'Glue (extended)', artist: 'BICEP', location: 'C:\\Users\\me\\Music\\Bicep - Glue (Extended).mp3', fileType: 'mp3' });
  });
});

describe('다시 이은 경로 내보내기', async () => {
  const { buildExport } = await import('../../export/formats');
  it('Rekordbox XML·Traktor NML에 새 경로가 들어가고 큐가 남는다', () => {
    const t = { ...track('moved', locationFor('C:\\Users\\me\\Music\\', 'New/moved.mp3'), { title: 'Moved' }), cues: [{ type: 'cue' as const, startSec: 1, hotcue: 0, name: 'A' }] };
    const job = { baseName: '경로 다시 잇기', playlists: [{ name: '경로 다시 잇기', trackIds: ['moved'] }], tracks: new Map([['moved', t]]), sourcePlatform: 'rekordbox' as const };
    const xml = String(buildExport('rekordbox', job).data);
    expect(xml).toContain('file://localhost/C:/Users/me/Music/New/moved.mp3');
    expect(xml).toMatch(/POSITION_MARK[^>]*Name="A"/);
    const nml = String(buildExport('traktor', job).data);
    expect(nml).toContain('DIR="/:Users/:me/:Music/:New/:"');
    expect(nml).toContain('FILE="moved.mp3"');
  });
});
