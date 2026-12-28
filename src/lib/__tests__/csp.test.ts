import { describe, expect, it } from 'vitest';
import { CSP, connectAllowed } from '../csp';
import { SPLEETER_4STEMS } from '../stems/models';

describe('외부 전송 차단', () => {
  it('스템 모델 주소와 그 CDN은 허용한다', () => {
    for (const f of SPLEETER_4STEMS.files) expect(connectAllowed(f.url)).toBe(true);
    expect(connectAllowed('https://us.aws.cdn.hf.co/xet-bridge-us/abc')).toBe(true);
    expect(connectAllowed('https://cas-bridge.xethub.hf.co/x')).toBe(true);
  });

  it('그 밖의 주소는 막는다', () => {
    expect(connectAllowed('https://example.com/upload')).toBe(false);
    expect(connectAllowed('https://huggingface.co.evil.com/x')).toBe(false);
    expect(connectAllowed('https://evilhf.co/x')).toBe(false);
    expect(connectAllowed('http://huggingface.co/x')).toBe(false);
  });

  it('주요 지시어가 들어 있다', () => {
    expect(CSP).toContain("default-src 'self'");
    expect(CSP).toContain("form-action 'none'");
    expect(CSP).not.toContain("'unsafe-eval'");
    expect(CSP).not.toMatch(/script-src[^;]*'unsafe-inline'/);
  });
});
