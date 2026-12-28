// coi-serviceworker 설정(index.html 참고). 인라인 스크립트는 외부 전송 차단 정책(CSP)에 막혀서 파일로 둔다.
window.coi = { coepCredentialless: () => true, quiet: true };
