import { describe, expect, it } from 'vitest';
import { packVorbisComment } from '../../flac/metadata';
import { parseBeatgrid, parseMarkers2, readSeratoTags, seratoFromId3 } from '../serato-tags';

const enc = new TextEncoder();
const cat = (...p: Uint8Array[]): Uint8Array<ArrayBuffer> => {
  const out = new Uint8Array(p.reduce((a, x) => a + x.length, 0));
  let o = 0;
  for (const x of p) {
    out.set(x, o);
    o += x.length;
  }
  return out;
};
const u32 = (n: number) => Uint8Array.from([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
const f32 = (n: number) => {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setFloat32(0, n);
  return b;
};
const cstr = (s: string) => cat(enc.encode(s), Uint8Array.of(0));
const entry = (name: string, data: Uint8Array) => cat(cstr(name), u32(data.length), data);
const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));

/** Serato Markers2 GEOB 데이터(실제처럼 base64를 72자마다 줄바꿈하고 패딩을 뺀다) */
function markers2(): Uint8Array {
  const cue = (idx: number, ms: number, rgb: number[], name: string) =>
    entry('CUE', cat(Uint8Array.of(0, idx), u32(ms), Uint8Array.of(0, ...rgb, 0, 0), cstr(name)));
  const loop = entry('LOOP', cat(Uint8Array.of(0, 0), u32(64000), u32(72000), Uint8Array.of(255, 255, 255, 255, 0, 0x27, 0xaa, 0xe1, 0, 0), cstr('Drop loop')));
  const payload = cat(Uint8Array.of(1, 1), entry('COLOR', Uint8Array.of(0, 0xff, 0x99, 0xff)), cue(0, 123, [0xcc, 0, 0], 'Intro'), cue(3, 96500, [0, 0xcc, 0], ''), loop, entry('BPMLOCK', Uint8Array.of(0)), Uint8Array.of(0));
  const text = b64(payload).replace(/=+$/, '').replace(/(.{72})/g, '$1\n');
  return cat(Uint8Array.of(1, 1), enc.encode(text), new Uint8Array(32));
}

function beatgrid(): Uint8Array {
  // 마커 2개: 0.05초에서 시작해 128박 뒤 60.05초(= 128 BPM), 마지막 마커 60.05초 128.5 BPM
  return cat(Uint8Array.of(1, 0), u32(2), f32(0.05), u32(128), f32(60.05), f32(128.5), Uint8Array.of(0));
}

function geob(desc: string, data: Uint8Array) {
  const body = cat(Uint8Array.of(0), cstr('application/octet-stream'), Uint8Array.of(0), cstr(desc), data);
  return cat(enc.encode('GEOB'), u32(body.length), Uint8Array.of(0, 0), body);
}

function id3v23(frames: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const body = cat(...frames);
  const n = body.length;
  return cat(enc.encode('ID3'), Uint8Array.of(3, 0, 0, (n >> 21) & 127, (n >> 14) & 127, (n >> 7) & 127, n & 127), body);
}

const wrapped = (desc: string, data: Uint8Array) => b64(cat(cstr('application/octet-stream'), Uint8Array.of(0), cstr(desc), data));

describe('Serato 데이터', () => {
  it('Markers2: 핫큐·루프·곡 색', () => {
    const m = parseMarkers2(markers2());
    expect(m.color).toBe('#ff99ff');
    expect(m.cues).toEqual([
      { type: 'cue', hotcue: 0, startSec: 0.123, color: '#cc0000', name: 'Intro' },
      { type: 'loop', hotcue: null, startSec: 64, endSec: 72, name: 'Drop loop' },
      { type: 'cue', hotcue: 3, startSec: 96.5, color: '#00cc00' },
    ]);
  });
  it('BeatGrid: 마커 사이 박 수로 BPM', () => {
    expect(parseBeatgrid(beatgrid())).toEqual([
      { startSec: 0.05, bpm: 128 },
      { startSec: 60.05, bpm: 128.5 },
    ]);
  });
  it('ID3v2.3 GEOB', () => {
    const t = seratoFromId3(id3v23([geob('Serato Markers2', markers2()), geob('Serato BeatGrid', beatgrid()), geob('Serato Overview', new Uint8Array(10))]));
    expect(t.cues).toHaveLength(3);
    expect(t.beatgrid).toHaveLength(2);
  });
});

describe('파일에서 태그 부분만 읽기', () => {
  it('MP3', async () => {
    const mp3 = cat(id3v23([geob('Serato Markers2', markers2())]), Uint8Array.of(0xff, 0xfb, 0x90, 0), new Uint8Array(1000));
    const t = await readSeratoTags(new Blob([mp3]));
    expect(t?.cues.map((c) => c.hotcue)).toEqual([0, null, 3]);
  });

  it('FLAC(Vorbis 코멘트)', async () => {
    const vc = packVorbisComment('x', [
      ['TITLE', 'Song'],
      ['SERATO_MARKERS_V2', wrapped('Serato Markers2', markers2())],
      ['SERATO_BEATGRID', wrapped('Serato BeatGrid', beatgrid())],
    ]);
    const block = (type: number, last: boolean, body: Uint8Array) => cat(Uint8Array.of((last ? 0x80 : 0) | type, (body.length >> 16) & 255, (body.length >> 8) & 255, body.length & 255), body);
    const flac = cat(enc.encode('fLaC'), block(0, false, new Uint8Array(34)), block(4, true, vc), new Uint8Array(500));
    const t = await readSeratoTags(new Blob([flac]));
    expect(t?.cues).toHaveLength(3);
    expect(t?.beatgrid[0]).toEqual({ startSec: 0.05, bpm: 128 });
  });

  it('WAV(id3 청크)', async () => {
    const tag = id3v23([geob('Serato Markers2', markers2())]);
    const le = (n: number) => Uint8Array.from([n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255]);
    const fmt = cat(enc.encode('fmt '), le(16), new Uint8Array(16));
    const id3 = cat(enc.encode('id3 '), le(tag.length), tag, tag.length & 1 ? Uint8Array.of(0) : new Uint8Array(0));
    const wav = cat(enc.encode('RIFF'), le(4 + fmt.length + id3.length), enc.encode('WAVE'), fmt, id3);
    expect((await readSeratoTags(new Blob([wav])))?.cues).toHaveLength(3);
  });

  it('M4A(----:com.serato.dj:markersv2)', async () => {
    const atom = (type: string, ...body: Uint8Array[]) => {
      const b = cat(...body);
      return cat(u32(8 + b.length), enc.encode(type), b);
    };
    const full = (type: string, ...body: Uint8Array[]) => atom(type, new Uint8Array(4), ...body);
    const free = atom(
      '----',
      full('mean', enc.encode('com.serato.dj')),
      full('name', enc.encode('markersv2')),
      atom('data', u32(1), u32(0), enc.encode(wrapped('Serato Markers2', markers2()))),
    );
    const moov = atom('moov', atom('udta', full('meta', atom('ilst', free))));
    const m4a = cat(atom('ftyp', enc.encode('M4A '), new Uint8Array(4)), atom('mdat', new Uint8Array(300)), moov);
    expect((await readSeratoTags(new Blob([m4a])))?.cues).toHaveLength(3);
  });

  it('Serato 태그가 없으면 undefined', async () => {
    expect(await readSeratoTags(new Blob([id3v23([])]))).toBeUndefined();
    expect(await readSeratoTags(new Blob([new Uint8Array(100)]))).toBeUndefined();
  });
});

describe('음원 폴더 ↔ 라이브러리 곡', () => {
  it('파일 이름이 같으면 경로 끝이 더 많이 겹치는 곡으로', async () => {
    const { matchFiles } = await import('../serato-merge');
    const tracks = [
      { id: 'a', title: 'A', artist: '', cues: [], beatgrid: [], location: '/Users/dj/Music/House/song.mp3' },
      { id: 'b', title: 'B', artist: '', cues: [], beatgrid: [], location: '/Users/dj/Music/Techno/song.mp3' },
      { id: 'c', title: 'C', artist: '', cues: [], beatgrid: [], location: 'D:\\Music\\Other.FLAC' },
    ];
    const f = (path: string) => ({ path, file: new Blob([]) });
    const files = [f('Music/Techno/song.mp3'), f('Music/House/song.mp3'), f('Music/other.flac'), f('Music/extra.mp3')];
    const m = matchFiles(tracks, files);
    expect(m.get('a')?.path).toBe('Music/House/song.mp3');
    expect(m.get('b')?.path).toBe('Music/Techno/song.mp3');
    expect(m.get('c')?.path).toBe('Music/other.flac');
    expect(m.size).toBe(3);
  });

  it('큐가 비어 있는 곡만 채우고 요약을 낸다', async () => {
    const { readSeratoFolder } = await import('../serato-merge');
    const mp3 = cat(id3v23([geob('Serato Markers2', markers2()), geob('Serato BeatGrid', beatgrid())]), new Uint8Array(100));
    const lib = {
      platform: 'serato',
      tracks: [
        { id: 'a', title: 'A', artist: '', cues: [], beatgrid: [], location: '/Users/dj/Music/a.mp3' },
        { id: 'b', title: 'B', artist: '', cues: [{ type: 'cue', hotcue: 0, startSec: 1 }], beatgrid: [], location: '/Users/dj/Music/b.mp3' },
      ],
      playlists: [],
      warnings: ['Serato 큐 포인트와 재생 횟수는 database V2에 없어서 불러오지 않았습니다.'],
    } as never;
    const { library, summary } = await readSeratoFolder(lib, [
      { path: 'Music/a.mp3', file: new Blob([mp3]) },
      { path: 'Music/b.mp3', file: new Blob([mp3]) },
      { path: 'Music/zzz.mp3', file: new Blob([mp3]) },
    ]);
    expect(summary).toMatchObject({ files: 3, matched: 2, withTags: 2, hotcues: 2, loops: 1, grids: 2, kept: 1, unmatched: ['Music/zzz.mp3'] });
    const [a, b] = (library as { tracks: { cues: unknown[]; beatgrid: unknown[] }[] }).tracks;
    expect(a.cues).toHaveLength(3);
    expect(b.cues).toHaveLength(1);
    expect(b.beatgrid).toHaveLength(2);
    expect((library as { warnings: string[] }).warnings).toEqual([]);
  });
});
