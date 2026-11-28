/// <reference types="node" />
/**
 * 실제 음원 테스트. test-audio/가 없으면 건너뛴다(node scripts/fetch-test-audio.mjs로 받기).
 * 변환 결과는 test-audio/out/에 저장해서 브라우저 디코더로도 확인할 수 있게 한다.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { convertToFlac, inspectAudio, mergeTags, tagsFromFileName, flacFileName } from '../convert';
import { decodeFlac } from '../decoder';
import { readFlacMetadata } from '../metadata';

const dir = join(process.cwd(), 'test-audio');
const has = existsSync(dir);
const files = has ? readdirSync(dir).filter((f) => /\.(wav|flac)$/i.test(f)) : [];
const outDir = join(dir, 'out');

describe.skipIf(!has || !files.length)('테스트 음원', () => {
  if (has) mkdirSync(outDir, { recursive: true });
  const report: string[] = [];

  for (const f of files.filter((x) => /\.wav$/i.test(x))) {
    it(`WAV → FLAC: ${f}`, { timeout: 120_000 }, () => {
      const bytes = new Uint8Array(readFileSync(join(dir, f)));
      const info = inspectAudio(bytes);
      const tags = mergeTags(info.tags, tagsFromFileName(f), { comment: 'converted by support-to-dj test' });
      const res = convertToFlac(bytes, tags, undefined, { level: 'normal' });
      expect(res.verified).toBe(true);
      writeFileSync(join(outDir, flacFileName(f)), res.flac);
      const meta = readFlacMetadata(res.flac);
      expect(meta.tags.title).toBe(tags.title);
      report.push(
        `${f}: ${info.bitsPerSample}bit ${info.format} ${info.sampleRate}Hz ${info.durationSec.toFixed(1)}s → ` +
          `${(res.outputBytes / 1e6).toFixed(1)}MB (${((res.outputBytes / res.inputBytes) * 100).toFixed(1)}%), ` +
          `인코딩 ${res.encodeMs}ms, 검증 ${res.verifyMs}ms, 무손실 ${res.lossless ? '예' : '아니오'}` +
          (res.warnings.length ? ` | ${res.warnings.join(' / ')}` : ''),
      );
    });
  }

  for (const f of files.filter((x) => /\.flac$/i.test(x))) {
    it(`libFLAC으로 만든 파일 디코딩 + 태그만 다시 쓰기: ${f}`, { timeout: 120_000 }, () => {
      const bytes = new Uint8Array(readFileSync(join(dir, f)));
      const t0 = performance.now();
      const dec = decodeFlac(bytes);
      const ms = Math.round(performance.now() - t0);
      expect(dec.md5Ok).toBe(true);
      const res = convertToFlac(bytes, mergeTags({ genre: 'Electronic' }, dec.meta.tags), undefined);
      expect(res.retagOnly && res.verified).toBe(true);
      expect(decodeFlac(res.flac).md5Ok).toBe(true);
      writeFileSync(join(outDir, `retag - ${f}`), res.flac);
      report.push(`${f}: libFLAC 파일 디코딩 MD5 일치, ${dec.frames}프레임 ${ms}ms, 벤더 "${dec.meta.vendor}"`);
    });
  }

  it('요약', () => {
    console.log(`\n${report.join('\n')}\n`);
  });
});
