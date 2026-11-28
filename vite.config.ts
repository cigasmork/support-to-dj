import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

// 스템 분리(onnxruntime-web)의 멀티스레드 WASM은 SharedArrayBuffer가 필요하고, 그러려면 페이지가
// 교차 출처 격리(crossOriginIsolated) 상태여야 한다. credentialless는 다른 출처 리소스를 막지 않는 완화된 방식.
// 배포할 때도 정적 호스팅에서 같은 두 헤더를 붙인다(없으면 한 스레드로 느리게 돈다).
const isolation = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'credentialless',
};

export default defineConfig({
  // GitHub Pages는 /저장소이름/ 아래에 올라가서 워크플로가 BASE_PATH를 넘긴다(라우팅은 해시라 경로만 맞추면 된다)
  base: process.env.BASE_PATH ?? '/',
  plugins: [react()],
  worker: { format: 'es' },
  server: { headers: isolation },
  preview: { headers: isolation },
  optimizeDeps: { exclude: ['onnxruntime-web'] },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
