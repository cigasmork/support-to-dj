import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Plugin } from 'vite';
import { CSP } from './src/lib/csp.ts';

// 스템 분리(onnxruntime-web)의 멀티스레드 WASM은 SharedArrayBuffer가 필요하고, 그러려면 페이지가
// 교차 출처 격리(crossOriginIsolated) 상태여야 한다. credentialless는 다른 출처 리소스를 막지 않는 완화된 방식.
// 배포할 때도 정적 호스팅에서 같은 두 헤더를 붙인다(없으면 한 스레드로 느리게 돈다).
const isolation = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'credentialless',
};

// 외부 전송 차단(src/lib/csp.ts). 빌드에만 넣는다: 개발 서버의 HMR은 인라인 스크립트를 써서 막히기 때문.
// 페이지에는 meta 태그로, 워커에는 서비스 워커가 붙이는 헤더로 같은 정책을 건다(워커는 meta를 물려받지 않는다).
function csp(): Plugin {
  let outDir = 'dist';
  return {
    name: 'crate-reader-csp',
    apply: 'build',
    configResolved(c) {
      outDir = c.build.outDir;
    },
    transformIndexHtml: () => [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: CSP }, injectTo: 'head-prepend' }],
    writeBundle() {
      const sw = join(outDir, 'coi-serviceworker.js');
      const src = readFileSync(sw, 'utf8');
      const out = src.replace('const workerCsp = "";', `const workerCsp = ${JSON.stringify(CSP)};`);
      if (out === src) throw new Error('coi-serviceworker.js에 워커 CSP 자리가 없어요');
      writeFileSync(sw, out);
    },
  };
}

export default defineConfig({
  // GitHub Pages는 /저장소이름/ 아래에 올라가서 워크플로가 BASE_PATH를 넘긴다(라우팅은 해시라 경로만 맞추면 된다)
  base: process.env.BASE_PATH ?? '/',
  plugins: [react(), csp()],
  worker: { format: 'es' },
  server: { headers: isolation },
  preview: { headers: { ...isolation, 'Content-Security-Policy': CSP } },
  optimizeDeps: { exclude: ['onnxruntime-web'] },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
