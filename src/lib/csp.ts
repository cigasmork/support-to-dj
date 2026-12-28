/**
 * 외부 전송 차단(Content-Security-Policy). 브라우저가 이 목록 밖으로는 데이터를 보내지도 받지도 못하게 막아서,
 * 코드에 실수가 있어도 음원·라이브러리가 밖으로 나갈 수 없다.
 *
 * 밖으로 나가는 접속은 스템 분리 모델(Hugging Face, 한 번만 받고 보관)뿐이다. 모델 주소는 지역마다 다른
 * CDN(us.aws.cdn.hf.co 같은 곳)으로 넘어가서 *.hf.co를 함께 열어 둔다. 이 모델 주소들은 받기만 하고,
 * 곡이나 라이브러리를 보내는 코드는 없다.
 *
 * 적용되는 곳: 빌드한 index.html의 meta 태그(페이지), vite preview 헤더, 서비스 워커가 워커 스크립트에
 * 붙이는 헤더(워커는 페이지의 meta 정책을 물려받지 않는다). 개발 서버는 HMR 인라인 스크립트 때문에 뺀다.
 */
export const MODEL_HOSTS = ['https://huggingface.co', 'https://*.huggingface.co', 'https://*.hf.co'];

export const CSP_DIRECTIVES: Record<string, string[]> = {
  'default-src': ["'self'"],
  // onnxruntime-web이 WASM을 컴파일하려면 wasm-unsafe-eval이 필요하다(일반 eval은 여전히 막힌다)
  'script-src': ["'self'", "'wasm-unsafe-eval'"],
  'worker-src': ["'self'", 'blob:'],
  // React의 style 속성(진행 막대 폭 등)
  'style-src': ["'self'", "'unsafe-inline'"],
  'img-src': ["'self'", 'data:', 'blob:'],
  'media-src': ["'self'", 'blob:'],
  // 작은 글꼴 조각은 빌드가 data: 주소로 넣는다(밖으로 나가는 접속이 아니다)
  'font-src': ["'self'", 'data:'],
  'connect-src': ["'self'", 'blob:', 'data:', ...MODEL_HOSTS],
  'frame-src': ["'none'"],
  'object-src': ["'none'"],
  'base-uri': ["'self'"],
  'form-action': ["'none'"],
};

export const CSP = Object.entries(CSP_DIRECTIVES)
  .map(([k, v]) => `${k} ${v.join(' ')}`)
  .join('; ');

/** connect-src가 이 주소를 허용하는지(테스트용 간단 판정: 'self'는 빼고 https 호스트와 *. 와일드카드만) */
export function connectAllowed(url: string): boolean {
  const u = new URL(url);
  return CSP_DIRECTIVES['connect-src'].some((src) => {
    if (!src.startsWith('https://') || u.protocol !== 'https:') return false;
    const host = src.slice('https://'.length);
    return host.startsWith('*.') ? u.hostname.endsWith(host.slice(1)) : u.hostname === host;
  });
}
