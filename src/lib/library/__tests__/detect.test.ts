import { describe, expect, it } from 'vitest';
import { detectKind, xmlRootName } from '../detect';
import { computeSummary } from '../summary';
import { sampleRekordboxXml } from '../sample';
import { LibraryError } from '../types';
import { enc, parseFiles, parseText } from './helpers';

describe('형식 판별', () => {
  it('주석과 DOCTYPE을 건너뛰고 루트를 찾는다', () => {
    expect(xmlRootName('<?xml version="1.0"?>\n<!-- <NML> -->\n<!DOCTYPE plist><plist>')).toBe('plist');
  });

  it('UTF-16 BOM 파일', () => {
    const s = '<?xml version="1.0" encoding="UTF-16"?><NML VERSION="19"></NML>';
    const b = new Uint8Array(2 + s.length * 2);
    b[0] = 0xff;
    b[1] = 0xfe;
    for (let i = 0; i < s.length; i++) b[2 + i * 2] = s.charCodeAt(i);
    expect(detectKind('c.nml', b).kind).toBe('traktor');
  });

  it('음원 파일은 안내 메시지', () => {
    const mp3 = new Uint8Array([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 0, 0, 0, 0]);
    try {
      parseFiles([{ name: 'song.mp3', bytes: mp3 }]);
      expect.unreachable();
    } catch (e) {
      expect((e as LibraryError).code).toBe('audio_file');
    }
  });

  it('모르는 형식', () => {
    expect(() => parseText('notes.txt', 'hello')).toThrowError(/지원하지 않는/);
    expect(() => parseText('x.xml', '<?xml version="1.0"?><svg></svg>')).toThrowError(/지원하지 않는/);
  });

  it('라이브러리 파일 여러 개면 첫 번째만', () => {
    const a = sampleRekordboxXml(10);
    const lib = parseFiles([
      { name: 'a.xml', bytes: enc(a) },
      { name: 'b.xml', bytes: enc(a) },
    ]);
    expect(lib.warnings.some((w) => w.includes('첫 번째'))).toBe(true);
  });
});

describe('예시 라이브러리와 요약', () => {
  it('예시 XML을 파싱하고 요약한다', () => {
    const lib = parseText('sample.xml', sampleRekordboxXml());
    // 160곡 + Gig check용으로 일부러 문제를 넣은 11곡(그중 1곡은 BPM 없음)
    expect(lib.tracks).toHaveLength(171);
    expect(lib.playlists.map((p) => p.name)).toEqual(['Friday Warmup', 'Peak Time', 'New Arrivals']);
    const s = computeSummary(lib);
    expect(s.trackCount).toBe(171);
    expect(s.withBpm).toBe(170);
    expect(s.withKey).toBeGreaterThan(130);
    expect(s.withHotCues).toBeGreaterThan(80);
    expect(s.bpmMedian).toBeGreaterThan(110);
    expect(s.lowBitrate).toBeGreaterThan(0);
    expect(s.genres.length).toBeGreaterThan(3);
  });

  it('큰 라이브러리(2만 곡)도 빠르게', () => {
    const xml = sampleRekordboxXml(20000);
    const t0 = performance.now();
    const lib = parseText('big.xml', xml);
    const ms = performance.now() - t0;
    expect(lib.tracks).toHaveLength(20011);
    expect(ms).toBeLessThan(8000);
  });
});
