# M5a. WAV → FLAC 무손실 변환 + 태그 입히기

## 목표
WAV 파일을 **비트 단위로 똑같은** FLAC으로 바꾸고, DJ 앱이 읽는 태그(제목, 아티스트, BPM, 키, 커버 등)를 넣는다. 업로드 없이 브라우저 안에서 처리한다. 이미 있는 FLAC은 오디오를 그대로 두고 태그만 다시 쓸 수 있다.

## 왜 필요한가
- WAV는 태그 지원이 약해서 DJ 앱마다 제목, 아티스트, 아트워크가 다르게 보이거나 빠진다.
- FLAC은 무손실이면서 용량이 50~70%로 줄고, 표준 태그(Vorbis comment)와 커버 이미지를 지원한다.

## 처리 흐름
1. WAV 읽기(`lib/flac/wav.ts`)
   - 지원: PCM 8/16/24비트, WAVE_FORMAT_EXTENSIBLE, IEEE float 32/64비트
   - 기존 태그 읽기: `LIST/INFO`(INAM, IART, IPRD, IGNR, ICRD, ICMT, ITRK), `id3 ` 청크(ID3v2 텍스트 프레임, APIC 커버)
2. **float WAV 처리**: FLAC은 정수만 저장한다.
   - 모든 샘플이 24비트 정수로 정확히 표현되면 24비트로 바꾼다. 이 경우는 **무손실**이다.
   - 아니면 24비트로 반올림하고 **"완전 무손실 아님(오차 −144dB 이하)"이라고 표시**한 뒤 사용자가 확인하게 한다.
3. FLAC 인코딩(`lib/flac/encoder.ts`, 직접 구현, 외부 라이브러리 없음)
   - 블록 4096샘플
   - 서브프레임: CONSTANT / FIXED(차수 0~4) / LPC(차수 최대 12, Levinson-Durbin, 계수 양자화) / VERBATIM 중 가장 작은 것
   - 스테레오: 독립 / L-S / S-R / M-S 중 가장 작은 것
   - "wasted bits"(하위 비트가 늘 0인 경우) 처리
   - 잔차: Rice 부호화, 파티션 차수 0~8 탐색, 필요하면 5비트 파라미터(RICE2)
   - STREAMINFO의 MD5(원본 샘플), 프레임 헤더 CRC-8, 프레임 CRC-16
4. 메타데이터 블록: STREAMINFO → VORBIS_COMMENT → PICTURE(선택) → PADDING(8KB, DJ 앱이 태그를 고칠 때 파일 전체를 다시 쓰지 않게)
5. **검증**: 만든 FLAC을 직접 만든 디코더로 다시 풀어서 원본 샘플과 비교하고 MD5를 확인한다. 일치하면 "무손실 확인 ✓"을 표시한다. 하나라도 다르면 그 파일은 실패로 처리하고 내려받기를 막는다.

## 태그 (Vorbis comment)
| 화면 항목 | 필드 | 비고 |
|---|---|---|
| 제목 | TITLE | |
| 아티스트 | ARTIST | 여러 명이면 필드를 여러 번 |
| 앨범 | ALBUM | |
| 앨범 아티스트 | ALBUMARTIST | |
| 장르 | GENRE | |
| 연도 | DATE | YYYY |
| 트랙 번호 | TRACKNUMBER | |
| 레이블 | LABEL | DJ 앱 호환성 **확인 필요** |
| 리믹서 | REMIXER | |
| BPM | BPM | 정수 또는 소수 1자리 |
| 키 | INITIALKEY | 카멜롯/음이름 중 선택. DJ 앱 호환성 **확인 필요** |
| 코멘트 | COMMENT | |
| ISRC | ISRC | |
| 커버 | PICTURE 블록(종류 3 = 앞표지) | JPEG/PNG, 크기 자동 읽기 |

**미리 채우는 순서**(나중 것이 앞의 것을 덮지 않음, 빈 칸만 채움):
1. WAV 안의 기존 태그
2. 불러온 라이브러리에서 같은 파일 찾기(파일 이름 기준)
3. 파일 이름 "아티스트 - 제목 (믹스)" 해석
4. 오디오 분석값(M6 이후 BPM·키)

## 구현 상태 (2026-11-28)
구현 완료: `src/lib/flac/`, `src/lib/zip.ts`, `src/components/ConvertView.tsx`, 화면 `#/convert`

테스트 음원 결과(보통 수준, Node):
| 파일 | 형식 | 결과 | 크기 | 시간 |
|---|---|---|---|---|
| Sonatema - Bailando con Kuato | 16bit 44.1k 4:34 | 무손실 ✓ | 48.3 → 25.1MB (51.9%) | 인코딩 5.6초 + 검증 3.5초 |
| Sonatema - The Techno Funk Man | 16bit 44.1k 4:02 | 무손실 ✓ | 42.7 → 24.3MB (57.0%) | 5.0초 + 3.1초 |
| Techno music 001 | 24bit 44.1k 3:58 | 무손실 ✓ | 63.0 → 47.3MB (75.1%) | 5.1초 + 3.4초 |
| TR-909 House Beat | 32bit float 8초 | 24bit 반올림(−144dB), 경고 표시 | 2.8 → 0.8MB | 0.1초 |
| Inter Album - Track 1 (libFLAC) | FLAC 24bit 48k | 자체 디코더 MD5 일치, 태그만 바꿔도 오디오 바이트 동일 | – | 디코딩 0.9초 |

- Chrome 내장 FLAC 디코더로도 확인했다. PCM 3곡은 원본 WAV와 다른 샘플이 0개다. float 곡은 최대 차이 2^-24(반올림 크기)다.
- 아직 안 한 것:
  - libFLAC과의 압축률 비교(이 PC에 flac이 없음)
  - Rekordbox·Traktor·Serato에서 LABEL·INITIALKEY 태그가 보이는지 확인(사람이 직접)
  - 인코딩 속도 개선(목표 < 5초에 걸쳐 있음)

## 화면 (`#/convert`)
- WAV(또는 태그만 고칠 FLAC)를 여러 개 끌어다 놓기
- 표: 파일 하나가 한 행, 태그 칸을 바로 고칠 수 있음. 맨 위 "모두에 적용" 행(앨범·장르·레이블·커버를 한 번에)
- 옵션: 압축 수준(빠름 / 보통 / 최대), 키 표기(8A / Am)
- 변환 버튼 → 파일마다 진행률 → 결과(원본 → FLAC 크기, 압축률, 무손실 확인 ✓)
- 내려받기: 파일별, 전체 ZIP, (Chrome) 폴더를 골라 바로 저장
- 원본 파일 이름 유지(`.wav` → `.flac`)

## 모듈
- `lib/flac/bitwriter.ts`, `bitreader.ts`, `crc.ts`, `md5.ts`
- `lib/flac/wav.ts`(읽기·기존 태그), `id3.ts`(id3 청크 읽기)
- `lib/flac/encoder.ts`, `decoder.ts`(검증용, 표준 FLAC도 읽음)
- `lib/flac/metadata.ts`(블록 읽기·쓰기, Vorbis comment, PICTURE, 태그만 다시 쓰기)
- `lib/flac/worker.ts`: 변환은 워커에서, 파일 2개씩 동시에
- `lib/zip.ts`: 압축 없는(store) ZIP 쓰기

## 완료 기준
- [ ] 합성 신호(무음, 사인파, 잡음, 클리핑, 모노, 8/16/24비트, 짧은 마지막 블록) 왕복 테스트에서 샘플이 100% 같다.
- [ ] 테스트 음원 4개 WAV 변환 → 자체 디코더와 **Chrome 내장 FLAC 디코더 둘 다**에서 원본과 샘플이 같다.
- [ ] 기존 libFLAC 파일(테스트 음원 FLAC)을 자체 디코더로 풀었을 때 MD5가 맞는다.
- [ ] 압축률이 libFLAC 기본 설정(-5) 대비 +3%p 이내(보통 수준 기준). 비교용 수치는 libFLAC이 생기면 측정, 아니면 공개 벤치마크 참고
- [ ] 4분 스테레오 16비트 변환 시간 < 5초(일반 노트북, 보통 수준)
- [ ] 태그를 넣은 파일을 자체 리더로 다시 읽으면 입력한 값과 같다. Rekordbox·Traktor·Serato에서 실제로 보이는지는 사람이 확인한다.
- [ ] float WAV가 정확히 24비트로 표현되지 않으면 경고가 나온다(TR-909 테스트 파일로 확인).

## 할 수 없는 것
- 32비트 정수 PCM은 지원하는 FLAC 디코더가 적어서 처음에는 거절한다(안내 메시지).
- RF64(4GB 초과 WAV)는 처음에는 지원하지 않는다.
