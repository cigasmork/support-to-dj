# crate reader

DJ 라이브러리를 점검하고 셋을 준비하는 브라우저 도구예요. **로그인도 서버도 없고, 파일을 업로드하지 않아요.** 라이브러리 파싱부터 음원 분석, 스템 분리까지 모두 브라우저 안에서 처리해요.

배포한 사이트는 **외부 전송 차단 정책(CSP)**을 걸어요. 브라우저가 이 사이트와 스템 모델 주소(Hugging Face, 처음 한 번 받기만 함) 말고는 어디에도 접속하지 못하게 막아서, 코드에 실수가 있어도 음원이나 라이브러리가 밖으로 나갈 수 없어요. 글꼴도 앱에 포함해서 외부 글꼴 서버에 접속하지 않아요. 정책은 [`src/lib/csp.ts`](src/lib/csp.ts)에 있어요. 상점 검색 링크처럼 사용자가 직접 누르는 링크는 새 페이지로 이동하는 것이라 이 정책과 상관없어요.

> A browser-only DJ prep tool: library checks, harmonic mixing, set building and audio analysis. No login, no server, no uploads.

**바로 쓰기: https://cigasmork.github.io/support-to-dj/** (설치 없이 브라우저에서 열면 돼요)

## 기능

### 라이브러리
| 화면 | 하는 일 |
|---|---|
| **라이브러리** | Rekordbox XML, Traktor NML, Serato, VirtualDJ, Apple Music 라이브러리를 읽어 공통 형식으로 보여줘요. 이 브라우저(IndexedDB)에만 저장돼요. |
| **파형과 재생** | 음악 폴더를 연결하면 곡마다 3밴드 파형(저음·중음·고음)을 만들어 이 브라우저에 저장하고, 비트와 핫큐를 보면서 바로 들을 수 있어요. 파일은 읽기만 해요. 예시 라이브러리에는 음원이 없어서 예시로 그린 파형을 보여줘요. |
| **키 휠** | 지금 곡에서 섞기 좋은 키 이동과 곡을 추천해요. 키 락 없이 템포를 바꿨을 때의 실효 키도 계산해요. |
| **공연 점검** | 낮은 비트레이트, 가짜 320, 키 없음, 중복, BPM 두 배·절반 오류, 잊힌 곡을 찾아요. 중복 곡의 큐·태그를 합칠 수 있어요. |
| **셋 만들기** | 에너지 곡선(웜업·빌드·피크·여정)에 맞춰 빔 서치로 셋을 짜고, 곡 사이 전환 큐까지 내보내요. |
| **크레이트** | 규칙(장르·BPM·키·에너지·날짜 등)으로 자동 플레이리스트를 만들어요. |
| **목록 매칭** | 붙여 넣은 트랙리스트나 CSV·M3U를 내 라이브러리와 맞춰요. |
| **태그 정리** | 장르 표기, 아티스트·제목 태그의 흔한 문제를 찾아 한꺼번에 고쳐요. 고른 변경은 음악 파일에 바로 쓰거나(Chrome·Edge, 백업·되돌리기 가능), DJ 앱에서 가져올 Rekordbox XML·Traktor NML로 내보내요. 파일에 쓸 때는 라이브러리 경로로 폴더 안 파일을 찾고, 파일 값이 라이브러리와 다른 칸은 기본으로 건너뛰어요. |

내보내기 형식: **m3u8, Rekordbox XML(큐 포함), Traktor NML, Serato 크레이트**.

Rekordbox에서 만든 핫 큐 3개를 한 곡에서 Traktor로 변환해 번호·이름·위치와 실제 이동을 확인했어요. 가변 그리드의 마커별 BPM은 달라질 수 있으므로 Traktor에서 박자를 확인해 주세요. [테스트 결과와 범위](docs/plan/10-traktor-serato-export.md)

### 오디오
| 기능 | 내용 |
|---|---|
| **음량** | ITU-R BS.1770 / EBU R128 통합 음량, 음량 범위, 트루 피크, 스트리밍 플랫폼별 재생 시 변화 |
| **음질** | 스펙트럼으로 고역이 잘린 주파수를 찾아 "가짜 320"·업스케일을 판정 |
| **BPM·키·코드** | 템포와 비트그리드, 카멜롯 키, 코드 진행 |
| **구조·오토 큐** | 인트로·드롭·브레이크를 찾아 큐를 만들고, 에너지를 추정해요. Serato 태그에 저장된 큐·루프·비트그리드도 읽어요. |
| **분석 태그 저장** | 분석한 키(`8A (Am)` 형식)와 에너지(1~10)를 MP3·FLAC·WAV·AIFF 사본에 저장해요. 여러 곡은 ZIP으로 한꺼번에 받을 수 있고 원본은 바꾸지 않아요. ENERGY 사용자 태그는 DJ 앱마다 표시 여부가 다를 수 있어요. |
| **폴더에 직접 고치기** | Chrome·Edge에서 음원 폴더를 쓰기 권한으로 열고, 분석한 키·에너지를 원본 파일에 써요. 폴더 전체를 한 번에 분석할 수도 있어요(이미 태그가 있는 곡은 건너뛰고, 멈췄다 다시 돌리면 분석한 곡은 바로 넘어가요). "태그 정리"와 같은 규칙(트랙 번호, 홍보 문구, 장르 통일 등)으로 제목·아티스트·장르·코멘트 같은 글자 태그도 원본에 고쳐 쓸 수 있어요. 바뀔 내용을 미리 보고 확인한 뒤에만 쓰고, 쓰기 전에 원본을 폴더 안 `_crate-reader-백업`에 복사해서 되돌릴 수 있어요. `{artist} - {title}` 같은 규칙으로 파일 이름도 한꺼번에 바꾸고 되돌릴 수 있고, 불러온 DJ 라이브러리에 있는 곡이면 새 경로를 넣은 XML/NML을 내려받을 수 있어요. 내용이 똑같은 파일과 태그·이름이 같은 곡을 찾아, 남길 파일을 고른 뒤 나머지를 `_crate-reader-휴지통` 폴더로 옮길 수 있어요(지우지 않음). 휴지통·백업 폴더는 크기와 내용을 확인한 뒤 버튼 하나로 비울 수 있어요. 불러온 라이브러리와 대조해 파일이 없는 곡(끊긴 경로)과 라이브러리에 없는 파일(고아 파일)을 찾고, 옮겨지거나 이름이 바뀐 파일로 다시 이은 XML/NML을 내보내요. |
| **스템 분리** | Spleeter 4스템(보컬·드럼·베이스·그 밖). 모델(75MB)은 처음 한 번만 받아 브라우저에 보관해요. WebGPU가 있으면 WebGPU로, 없으면 WASM으로 돌아요. |
| **오디오 → MIDI** | Spotify basic-pitch로 곡이나 스템을 MIDI로 바꿔요. 피아노 롤, 미리 듣기, `.mid` 내려받기. |
| **피치·템포 변경** | 키(±6반음)와 템포를 따로 바꿔 WAV로 저장해요. 위상 보코더를 직접 구현했어요. |
| **FLAC 변환** | 무손실 변환과 태그·커버 입히기 |

지원 음원: WAV, AIFF, FLAC(직접 디코딩), MP3, M4A/AAC, OGG/Opus, WebM(브라우저 디코딩).

## 실행

Node.js 20.19 이상(또는 22.12 이상)이 필요해요.

```bash
npm install
npm run dev        # 개발 서버
npm test           # 테스트(vitest)
npm run build      # dist/ 에 정적 파일 생성
```

결과물은 정적 파일이라 어디에나 올릴 수 있어요(라우팅은 해시 방식). 스템 분리를 여러 스레드로 빠르게 돌리려면 페이지가 교차 출처 격리 상태여야 해요. 서버가 아래 헤더를 보내면 가장 좋아요.

```
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: credentialless
```

헤더를 바꿀 수 없는 곳(GitHub Pages 등)에서는 `public/coi-serviceworker.js`가 서비스 워커로 같은 효과를 내요. 처음 방문할 때 한 번 새로고침돼요. 서비스 워커를 쓸 수 없는 환경(일부 시크릿 창, Safari 등)에서는 한 스레드로 느리게 돌아요.

외부 전송 차단 정책은 빌드할 때 `index.html`의 meta 태그로 들어가요. 워커는 페이지의 meta 정책을 물려받지 않아서, 서비스 워커가 워커 스크립트 응답에 같은 정책을 헤더로 붙여요. 서버에서 헤더를 보낼 수 있다면 `Content-Security-Policy`도 같이 보내면 가장 확실해요(`npm run preview`가 그렇게 해요). 개발 서버(`npm run dev`)에는 걸지 않아요.

### GitHub Pages 배포
`master`에 푸시하면 `.github/workflows/pages.yml`이 빌드해서 GitHub Pages에 올려요. 저장소 이름 아래 경로(`/support-to-dj/`)에 맞게 `BASE_PATH`를 넘겨 빌드해요.

### 테스트 음원
`node scripts/fetch-test-audio.mjs`를 실행하면 Wikimedia Commons의 자유 라이선스 음원 5곡을 `test-audio/`에 받아요. 음원은 git에 넣지 않아요. 출처와 라이선스는 `scripts/test-audio.sources.json`에 있어요.

## 구조

```
src/
  components/   화면(React)
  lib/
    library/    라이브러리 파서(Rekordbox·Traktor·Serato·VirtualDJ·Apple), Serato 태그
    harmony/    카멜롯 키 관계, 실효 키
    gig/ set/ crates/ match/ tidy/ genre/   라이브러리 기능
    export/     m3u8 · Rekordbox XML · Traktor NML · Serato 크레이트 쓰기
    audio/      디코딩, 음량, 스펙트럼, 템포·키·코드, 구조, 웨이브폼
    stems/      Spleeter 스템 분리(onnxruntime-web)
    midi/       basic-pitch 오디오 → MIDI, SMF 쓰기
    stretch/    피치·템포 변경(위상 보코더)
    flac/       FLAC 인코더, WAV
    fs/         음원 폴더 열기·훑기, 변경 계획 검사, 태그 쓰기·태그 정리(폴더·라이브러리 기준)·파일명 바꾸기·중복 정리·라이브러리 대조·백업·되돌리기
docs/plan/      기획과 구현 상태 문서
```

무거운 계산(파싱, 분석, 스템, MIDI, 피치·템포)은 모두 Web Worker에서 돌아요.

## 문서
기획, 알고리즘, 검증 결과는 [`docs/plan/`](docs/plan/README.md)에 있어요. 오디오 처리의 세부 내용은 [`docs/plan/04-audio.md`](docs/plan/04-audio.md)를 보세요.

## 라이선스
이 프로젝트는 [MIT](LICENSE)예요. 함께 들어 있는 외부 구성요소는 [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md)를 보세요.

- 분석 알고리즘(BPM·키·음량 등)은 공개된 고전 알고리즘으로 직접 구현했어요. AGPL인 essentia.js, LGPL인 SoundTouch는 쓰지 않아요.
- 모델은 라이선스를 확인한 것만 써요: basic-pitch(Apache-2.0, 앱에 포함), Spleeter 4스템(가중치 MIT, ONNX 변환 Apache-2.0, 요청할 때 받음).
