import { describe, expect, it } from 'vitest';
import { tagsMatch, writeAnalysisTags } from '../tag-write';
import { packBlocks, packStreamInfo, packVorbisComment, readFlacMetadata, unpackVorbisComment } from '../../flac/metadata';
import { parseId3 } from '../../flac/id3';
import { readAllTags } from '../../fs/read-tags';

const join = (...parts: Uint8Array[]) => { const b = new Uint8Array(parts.reduce((n, x) => n + x.length, 0)); let p = 0; for (const x of parts) { b.set(x, p); p += x.length; } return b; };
const audio = new Uint8Array([255, 251, 144, 0, 1, 2, 3]);
const latin = (s: string) => new Uint8Array([...s].map((c) => c.charCodeAt(0)));
/** ID3v2.3 프레임(Latin-1) */
const frame = (id: string, body: Uint8Array) => { const n = body.length; return join(latin(id), new Uint8Array([n >>> 24, n >>> 16, n >>> 8, n, 0, 0]), body); };
const id3 = (...frames: Uint8Array[]) => { const body = join(...frames); const n = body.length; return join(latin('ID3'), new Uint8Array([3, 0, 0, (n >>> 21) & 127, (n >>> 14) & 127, (n >>> 7) & 127, n & 127]), body); };
const textFrame = (id: string, s: string) => frame(id, join(new Uint8Array([0]), latin(s)));
const comm = (desc: string, s: string) => frame('COMM', join(new Uint8Array([0]), latin('eng'), latin(desc), new Uint8Array([0]), latin(s)));

describe('글자 태그 쓰기', () => {
  const mp3 = join(id3(textFrame('TIT2', '01 - GLUE'), textFrame('TPE1', 'Bicep'), comm('iTunNORM', ' 0000 1111'), comm('', 'Free Download www.x.com'), textFrame('TKEY', '8A')), audio);

  it('MP3: 고른 칸만 바꾸고 다른 프레임·iTunNORM 코멘트·오디오는 남긴다', () => {
    const out = writeAnalysisTags(mp3, 'a.mp3', { text: { title: 'Glue', comment: '', label: 'Ninja Tune', remixer: 'Four Tet' } });
    const t = readAllTags(out, 'a.mp3');
    expect(t).toMatchObject({ title: 'Glue', artist: 'Bicep', label: 'Ninja Tune', remixer: 'Four Tet', key: '8A' });
    expect(t.comment ?? '').not.toContain('Free Download');
    expect(new TextDecoder('latin1').decode(out)).toContain('iTunNORM');
    expect(out.slice(-audio.length)).toEqual(audio);
    expect(parseId3(out).tags.title).toBe('Glue');
  });

  it('MP3: 코멘트를 바꾸면 새 값이 읽히고, 다시 써도 프레임이 늘지 않는다', () => {
    const once = writeAnalysisTags(mp3, 'a.mp3', { text: { comment: '8A - Energy 6' } });
    const twice = writeAnalysisTags(once, 'a.mp3', { text: { comment: '8A - Energy 6' } });
    expect(readAllTags(twice, 'a.mp3').comment).toBe('8A - Energy 6');
    expect(twice.length).toBe(once.length);
    expect(tagsMatch(readAllTags(twice, 'a.mp3'), { text: { comment: '8A - Energy 6', title: '01 - GLUE' } })).toBe(true);
  });

  it('FLAC: 같은 뜻의 다른 이름(ORGANIZATION, DESCRIPTION)도 함께 바꾸고 나머지는 남긴다', () => {
    const stream = packStreamInfo({ minBlockSize: 16, maxBlockSize: 16, minFrameSize: 0, maxFrameSize: 0, sampleRate: 44100, channels: 2, bitsPerSample: 16, totalSamples: 1, md5: new Uint8Array(16) });
    const comments = packVorbisComment('vendor', [['TITLE', '01 - Glue'], ['ORGANIZATION', 'NINJA'], ['DESCRIPTION', 'promo'], ['INITIALKEY', '8A'], ['CUSTOM', 'keep']]);
    const input = join(packBlocks([{ type: 0, data: stream }, { type: 4, data: comments }]), audio);
    const out = writeAnalysisTags(input, 'a.flac', { text: { title: 'Glue', label: 'Ninja Tune', comment: '' } });
    const meta = readFlacMetadata(out);
    expect(unpackVorbisComment(meta.blocks.find((b) => b.type === 4)!.data).fields).toEqual([['INITIALKEY', '8A'], ['CUSTOM', 'keep'], ['TITLE', 'Glue'], ['LABEL', 'Ninja Tune']]);
    expect(out.slice(meta.audioOffset)).toEqual(audio);
    expect(readAllTags(out, 'a.flac')).toMatchObject({ title: 'Glue', label: 'Ninja Tune', key: '8A' });
  });

  it('WAV: ID3 청크에 쓰고 RIFF 크기를 맞춘다', () => {
    const fmt = join(latin('fmt '), new Uint8Array([16, 0, 0, 0]), new Uint8Array(16));
    const data = join(latin('data'), new Uint8Array([4, 0, 0, 0, 1, 2, 3, 4]));
    const body = join(latin('WAVE'), fmt, data);
    const n = body.length;
    const wav = join(latin('RIFF'), new Uint8Array([n & 255, (n >> 8) & 255, 0, 0]), body);
    const out = writeAnalysisTags(wav, 'a.wav', { text: { artist: 'Bicep', title: 'Glue', genre: 'Techno' } });
    expect(readAllTags(out, 'a.wav')).toMatchObject({ artist: 'Bicep', title: 'Glue', genre: 'Techno' });
    expect(new DataView(out.buffer).getUint32(4, true)).toBe(out.length - 8);
  });

  it('제어 문자는 빼고 쓴다, 빈 값이면 칸을 지운다', () => {
    const out = writeAnalysisTags(mp3, 'a.mp3', { text: { title: 'Gl\u0001ue ', artist: '' } });
    const t = readAllTags(out, 'a.mp3');
    expect(t.title).toBe('Glue');
    expect(t.artist).toBeUndefined();
  });
});

describe('코멘트 읽기', () => {
  it('iTunNORM보다 설명이 빈 코멘트를 읽는다', () => {
    const t = parseId3(join(id3(comm('iTunNORM', ' 0000'), comm('', 'real comment')), audio)).tags;
    expect(t.comment).toBe('real comment');
    expect(parseId3(join(id3(comm('iTunNORM', ' 0000')), audio)).tags.comment).toBeUndefined();
  });
});
