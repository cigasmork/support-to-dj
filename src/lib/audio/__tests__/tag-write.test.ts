import { describe, expect, it } from 'vitest';
import { writeAnalysisTags } from '../tag-write';
import { packBlocks, packStreamInfo, packVorbisComment, readFlacMetadata, unpackVorbisComment } from '../../flac/metadata';
import { parseId3 } from '../../flac/id3';

const join = (...parts: Uint8Array[]) => { const b = new Uint8Array(parts.reduce((n, x) => n + x.length, 0)); let p = 0; for (const x of parts) { b.set(x, p); p += x.length; } return b; };
const audio = new Uint8Array([255, 251, 144, 0, 1, 2, 3]);

describe('analysis tag writing', () => {
  it('writes MP3 tags and preserves audio and unrelated frames on repeat', () => {
    const first = writeAnalysisTags(audio, 'song.mp3', { key: 'A minor', energy: 7 });
    expect(parseId3(first).tags.key).toBe('A minor');
    const second = writeAnalysisTags(first, 'song.mp3', { key: 'C major', energy: 4 });
    expect(parseId3(second).tags.key).toBe('C major');
    expect(second.slice(-audio.length)).toEqual(audio);
    const text = new TextDecoder('utf-16le').decode(second);
    expect(text).toContain('ENERGY'); expect(text).not.toContain('A minor');
  });
  it('preserves FLAC fields, pictures, and audio while replacing only requested fields', () => {
    const stream = packStreamInfo({ minBlockSize: 16, maxBlockSize: 16, minFrameSize: 0, maxFrameSize: 0, sampleRate: 44100, channels: 2, bitsPerSample: 16, totalSamples: 1, md5: new Uint8Array(16) });
    const comments = packVorbisComment('vendor', [['TITLE', 'hello'], ['INITIALKEY', 'old'], ['ENERGY', '2'], ['CUSTOM', 'keep']]);
    const input = join(packBlocks([{type: 0, data: stream}, {type: 4, data: comments}, {type: 2, data: new Uint8Array([1, 2, 3])}]), audio);
    const result = writeAnalysisTags(input, 'song.flac', {key: 'A minor', energy: 7});
    const meta = readFlacMetadata(result);
    expect(unpackVorbisComment(meta.blocks.find(b => b.type === 4)!.data).fields).toEqual([['TITLE', 'hello'], ['CUSTOM', 'keep'], ['INITIALKEY', 'A minor'], ['ENERGY', '7']]);
    expect(meta.blocks.find(b => b.type === 2)!.data).toEqual(new Uint8Array([1, 2, 3]));
    expect(result.slice(meta.audioOffset)).toEqual(audio);
  });
  it('preserves original FLAC comment bytes and preserves energy when only key is written', () => {
    const stream = packStreamInfo({ minBlockSize: 16, maxBlockSize: 16, minFrameSize: 0, maxFrameSize: 0, sampleRate: 44100, channels: 2, bitsPerSample: 16, totalSamples: 1, md5: new Uint8Array(16) });
    const comments = packVorbisComment('vendor', [['customCase', '한글'], ['ENERGY', '3'], ['KEY', 'old']]);
    const input = join(packBlocks([{ type: 0, data: stream }, { type: 4, data: comments }]), audio);
    const result = writeAnalysisTags(input, 'song.flac', { key: 'C major' });
    const block = readFlacMetadata(result).blocks.find(b => b.type === 4)!;
    expect(new TextDecoder().decode(block.data)).toContain('customCase=한글');
    expect(unpackVorbisComment(block.data).fields).toEqual([['CUSTOMCASE', '한글'], ['ENERGY', '3'], ['INITIALKEY', 'C major']]);
  });
  it('replaces the existing MP3 energy frame rather than adding duplicates', () => {
    const first = writeAnalysisTags(audio, 'song.mp3', { energy: 7 });
    const second = writeAnalysisTags(first, 'song.mp3', { energy: 4 });
    const third = writeAnalysisTags(second, 'song.mp3', { energy: 8 });
    expect(third.length).toBe(first.length);
    expect(third.slice(-audio.length)).toEqual(audio);
  });
  it.each(['wav', 'aiff'] as const)('preserves %s chunks and replaces an existing ID3 chunk', (ext) => {
    const little = ext === 'wav';
    const str = (s: string) => new TextEncoder().encode(s);
    const makeChunk = (id: string, data: Uint8Array) => {
      const out = new Uint8Array(8 + data.length + (data.length & 1));
      out.set(str(id)); new DataView(out.buffer).setUint32(4, data.length, little); out.set(data, 8); return out;
    };
    const other = makeChunk(little ? 'data' : 'SSND', new Uint8Array([1, 2, 3, 4, 5]));
    const input = join(str(little ? 'RIFF' : 'FORM'), new Uint8Array(4), str(little ? 'WAVE' : 'AIFF'), other);
    new DataView(input.buffer).setUint32(4, input.length - 8, little);
    const first = writeAnalysisTags(input, `track.${ext}`, { key: 'A minor', energy: 7 });
    const second = writeAnalysisTags(first, `track.${ext}`, { key: 'C major', energy: 5 });
    expect(second.slice(12, 12 + other.length)).toEqual(other);
    expect(new DataView(second.buffer).getUint32(4, little)).toBe(second.length - 8);
    const start = 12 + other.length;
    expect(parseId3(second.subarray(start + 8)).tags.key).toBe('C major');
    expect(second.length).toBe(first.length);
  });
  it('refuses unsupported or damaged inputs', () => {
    expect(() => writeAnalysisTags(audio, 'x.wav', {key: 'A minor'})).toThrow();
    expect(() => writeAnalysisTags(new Uint8Array([73,68,51,3,0,128,0,0,0,0]), 'x.mp3', {key: 'A minor'})).toThrow();
    expect(() => writeAnalysisTags(new Uint8Array([102,76,97,67,128,0,0,20]), 'x.flac', {energy: 5})).toThrow();
  });
});
