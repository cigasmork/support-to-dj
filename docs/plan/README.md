# 기획 개요: DJ 준비 도구 (로그인 없음, 전부 브라우저 안에서)

- 작성일: 2026-11-28
- 범위: Key wheel, Gig check, Set builder, 오디오 처리
- 전제: 로그인·서버·결제 없음. 파일은 업로드하지 않고 브라우저 안에서만 처리한다.
- 이미 된 것: 라이브러리 파서(M0). 5개 앱 포맷을 공통 `Track` 모델로 읽는다(`src/lib/library/`).

## 문서
| 문서 | 내용 |
|---|---|
| [01-key-wheel.md](01-key-wheel.md) | 다음에 섞을 키와 곡 추천 |
| [02-gig-check.md](02-gig-check.md) | 라이브러리·공연 플레이리스트 점검 |
| [03-set-builder.md](03-set-builder.md) | 에너지 곡선으로 셋 자동 구성 |
| [04-audio.md](04-audio.md) | 음원 분석(BPM·키·LUFS·320 체크·오토 큐)과 스템 분리 |
| [05-wav-to-flac.md](05-wav-to-flac.md) | WAV → FLAC 무손실 변환 + 태그 입히기 |
| [06-gap-analysis.md](06-gap-analysis.md) | 다른 솔루션 대비 빠진 기능과 우선순위 |
| [07-track-matcher.md](07-track-matcher.md) | 목록 매칭: 붙여 넣은 목록을 내 라이브러리와 맞추기 |
| [08-smart-crates.md](08-smart-crates.md) | 스마트 크레이트: 규칙으로 자동 플레이리스트 |
| [09-tag-tidy.md](09-tag-tidy.md) | 태그·장르 정리 |
| [10-traktor-serato-export.md](10-traktor-serato-export.md) | Traktor NML·Serato 크레이트로 쓰기 |

테스트 음원: `node scripts/fetch-test-audio.mjs`를 실행하면 Wikimedia Commons의 자유 라이선스 음원 5곡을 `test-audio/`에 받는다(git 제외, 목록·라이선스는 `scripts/test-audio.sources.json`).

## 참고한 것과 우리 방식
두 사이트를 분석해서 **무엇을 하는지와 그 원리**만 참고하고, 코드·디자인·문구·이름은 쓰지 않는다. 화성 믹싱 규칙(카멜롯 이동, 트랜지션 기법)은 DJ 업계의 일반 지식이라 그대로 써도 된다.

beatsperyear에서 확인한 것 중 계획에 반영한 것:
- Key wheel은 키 이동 9종과 그 이동을 어떻게 섞을지(블렌드/빠른 믹스/컷)를 함께 보여준다. 플로어 분위기를 고르면 추천 이동이 바뀐다.
- Gig check는 4가지 문제(낮은 비트레이트, 키 없음, 중복, BPM 두 배/절반 오류)와 "잊힌 곡"을 보여준다. 점수 = 문제없는 곡 비율이다.
- Set builder는 에너지 곡선 프리셋(웜업/빌드/피크/여정)을 쓰고, BPM 목표·에너지 목표·키 이동 비용·재생 수를 점수로 합쳐 곡을 하나씩 고른다(탐욕법).

이번 계획에서 더 나아가는 것:
- 키 락을 끄고 템포를 바꾸면 실제로 들리는 키도 바뀐다. 이를 반영한 **실효 키**를 계산한다.
- Set builder는 탐욕법 대신 **빔 서치**를 써서, 앞에서 잘못 고른 곡 때문에 뒤가 무너지는 일을 줄인다.
- **Rekordbox XML 내보내기**를 넣는다. 만든 플레이리스트나 오토 큐를 DJ 앱으로 바로 가져갈 수 있다.
- 파일 크기와 길이로 실제 비트레이트를 역산해서 **"가짜 320"을 오디오 없이 1차로 걸러낸다**.

## 공통 기반 (M1, 다른 기능보다 먼저)
1. **화면 이동(라우팅)**: `#/library`, `#/keys`, `#/gig`, `#/set`, `#/audio/...`. 해시 방식이라 정적 호스팅으로 충분하다.
2. **라이브러리 보관**: 읽은 라이브러리를 IndexedDB에 저장해서 새로고침해도 남게 한다. "라이브러리 지우기" 버튼을 둔다.
3. **키 관계 모듈 `lib/harmony`**: 카멜롯 이동 분류, 이동 비용, 실효 키 계산. Key wheel, Set builder, Gig check가 함께 쓴다.
4. **에너지 추정 `lib/energy`**: 태그된 에너지(코멘트의 "Energy 6")가 없으면 장르와 BPM으로 1~10을 추정하고 "추정"으로 표시한다. 오디오 분석이 생기면 그 값으로 바꾼다.
5. **장르 정규화 `lib/genre`**: "Tech-House", "tech house" 같은 표기를 장르군으로 묶는다. 장르군마다 정상 BPM 범위가 있다(Gig check의 BPM 오류 감지와 Set builder가 쓴다).
6. **내보내기 `lib/export`**
   - `.m3u8`: 모든 DJ 앱이 읽는다. 플레이리스트만 담긴다.
   - **Rekordbox XML**: 플레이리스트와 큐 포인트를 담을 수 있다. Rekordbox의 "rekordbox xml" 보기에서 가져온다.
   - Traktor NML·Serato 크레이트도 쓴다([10-traktor-serato-export.md](10-traktor-serato-export.md)).
7. **공통 UI 부품**: 키 칩, 트랙 행, 트랙 검색 선택기, 빈 상태 안내("라이브러리를 먼저 넣어 주세요" + 예시 라이브러리 버튼).

## 마일스톤
| # | 내용 | 크기 | 선행 |
|---|---|---|---|
| M0 | 라이브러리 파서 | 완료 | – |
| M1 | 공통 기반(위 7개) | 완료 | M0 |
| M2 | Key wheel | 완료 | M1 중 harmony·energy만 먼저 만듦 |
| M3 | Gig check | 완료(Rekordbox 수동 확인 남음) | M1 |
| M4 | Set builder | 완료(Rekordbox 수동 확인 남음) | M1, M2의 harmony |
| M5a | WAV → FLAC 변환 + 태그 | 완료 | – |
| M4b | 목록 매칭(06 갭 분석 1순위) | 완료 | M1 export |
| M4c | 스마트 크레이트(06 갭 분석 2순위) | 완료 | M1 genre·export |
| M4d | 중복 곡 큐·태그 합치기(3순위) | 완료 | M3 |
| M4e | 태그·장르 정리(4순위) | 완료 | M1 genre·export |
| M4f | Traktor NML·Serato 크레이트 쓰기(6순위) | 완료 | M1 export |
| M4g | Set builder 전환 큐 내보내기(7순위) | 완료 | M4 |
| M5 | 오디오 기반 + LUFS 측정 + 320 체크 | 완료([04-audio.md](04-audio.md) 구현 상태) | – |
| M6 | BPM·키 감지 + 파형 | 완료([04-audio.md](04-audio.md) 구현 상태) | M5 |
| M7 | 오토 큐 + Rekordbox XML 큐 내보내기 | 완료([04-audio.md](04-audio.md) 구현 상태) | M5, M6, M1 export |
| M8 | 스템 분리(보컬/반주 → 4스템) | 완료(Spleeter 4스템, [04-audio.md](04-audio.md) 구현 상태) | M5 |
| M9 | 추가 기능(오디오→MIDI, 코드 인식, Serato 큐 읽기 등) | Serato 큐 읽기·코드 인식·오디오→MIDI·피치·템포 변경 완료 | – |

M2와 M3는 서로 독립이라 순서를 바꿀 수 있다. 오디오(M5~)는 라이브러리 기능과 별개 트랙이라 나란히 진행할 수 있다.

## 정한 기본값 (바꾸려면 말해 주세요)
1. **라이브러리를 기기에 저장한다**(IndexedDB). 이 브라우저에만 남는다.
2. **내보내기는 m3u8과 Rekordbox XML**로 시작한다.
3. **BPM·키·LUFS 분석은 직접 구현**한다. essentia.js는 성능이 좋지만 AGPL-3.0이라, 공개 서비스로 배포하면 전체 소스를 공개해야 하는 조건이 붙는다. 이 분석들은 공개된 고전 알고리즘으로 충분히 만들 수 있다.
4. **스템 분리 모델은 라이선스를 확인한 것만** 쓴다(04-audio.md의 라이선스 표 참고). 분석했던 사이트가 올려 둔 모델 파일은 쓰지 않는다.

## 라이선스 확인 표
| 후보 | 용도 | 라이선스 | 판단 |
|---|---|---|---|
| saxes | XML 파싱(사용 중) | ISC | 사용 |
| onnxruntime-web | ML 추론 | MIT | 사용(M8, 1.31.1) |
| ffmpeg.wasm | 디코딩·인코딩 | 래퍼는 MIT, 코어는 빌드에 따라 LGPL/GPL | 필요할 때만, 빌드 확인 |
| essentia.js | 오디오 분석 | AGPL-3.0 | 쓰지 않음(직접 구현) |
| basic-pitch (Spotify) | 오디오→MIDI | Apache-2.0 | 사용(M9, 모델 225KB 앱에 포함, 라이선스 전문 동봉) |
| Demucs (Meta) | 4스템 분리 | 코드 MIT, 가중치는 저자가 "과학적 목적 전용" | 쓰지 않음 |
| UVR MDX-Net 계열 모델 | 2스템 분리 | 공식 가중치 라이선스 없음 | 쓰지 않음 |
| Spleeter 4stems(ONNX 변환) | 4스템 분리 | 가중치 MIT(논문), 변환 Apache-2.0 | **사용**(M8) |
| SoundTouch | 피치·템포 변경 | LGPL-2.1 | 쓰지 않음 — 위상 보코더 직접 구현(M9) |
| Rubber Band | 피치·템포 변경 | GPL / 상용 | 쓰지 않음 |
