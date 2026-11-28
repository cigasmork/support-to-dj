// 테스트용 자유 라이선스 음원을 Wikimedia Commons에서 내려받아 test-audio/에 둔다.
// 목록과 라이선스는 scripts/test-audio.sources.json. 받은 파일은 SHA-1로 검증한다.
// 실행: node scripts/fetch-test-audio.mjs
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'test-audio');
const sources = JSON.parse(readFileSync(join(root, 'scripts', 'test-audio.sources.json'), 'utf8'));
mkdirSync(outDir, { recursive: true });

const sha1 = (buf) => createHash('sha1').update(buf).digest('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Commons는 연속 요청에 429를 돌려준다. Retry-After를 지키며 몇 번 다시 시도한다.
async function download(url, title) {
  for (let attempt = 1; attempt <= 6; attempt++) {
    const res = await fetch(url, { headers: { 'User-Agent': 'support-to-dj-test-corpus/0.1 (dev tool)' } });
    if (res.ok) {
      const buf = Buffer.from(await res.arrayBuffer());
      await sleep(3000);
      return buf;
    }
    if (res.status !== 429 && res.status < 500) throw new Error(`${title}: HTTP ${res.status}`);
    const wait = Math.min(120, Number(res.headers.get('retry-after')) || 10 * attempt);
    process.stdout.write(`(HTTP ${res.status}, ${wait}초 뒤 다시) `);
    await sleep(wait * 1000);
  }
  throw new Error(`${title}: 여러 번 시도했지만 받지 못했습니다`);
}

for (const s of sources) {
  const dest = join(outDir, s.title);
  if (existsSync(dest) && sha1(readFileSync(dest)) === s.sha1) {
    console.log(`있음  ${s.title}`);
    continue;
  }
  process.stdout.write(`받는 중 ${s.title} (${(s.bytes / 1e6).toFixed(1)}MB)… `);
  const buf = await download(s.url, s.title);
  if (sha1(buf) !== s.sha1) throw new Error(`${s.title}: SHA-1이 다릅니다`);
  writeFileSync(dest, buf);
  console.log('완료');
}

const credits = sources
  .map((s) => `- ${s.title} — ${s.artist} — ${s.license}${s.licenseUrl ? ` (${s.licenseUrl})` : ''} — ${s.page}`)
  .join('\n');
writeFileSync(join(outDir, 'CREDITS.md'), `# 테스트 음원 출처\n\n${credits}\n`);
console.log('출처: test-audio/CREDITS.md');
