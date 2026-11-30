# 다른 솔루션 대비 빠진 기능 (갭 분석)

- 작성일: 2026-11-28
- 비교 대상: Mixed In Key, Platinum Notes, Lexicon(Rekordcloud 흡수), Rekord Buddy·DJCU(공식 자료 없음, 리뷰 기준), DJ.Studio, beaTunes, rekordbox 7, Serato, tunebat·songdata, 그리고 이미 분석한 beatsperyear·brizm([site-analysis.md](../site-analysis.md))
- 제외: 이미 만들었거나 계획에 있는 기능(키/BPM 감지, LUFS, 320 체크, 파형, 오토 큐, 스템, 기본 중복 찾기, m3u8/Rekordbox XML 내보내기)
- 원칙: 로그인·서버 없이 브라우저 안에서 되는 것만 후보로 둔다.

## 우선순위 (상)
| # | 기능 | 가진 곳 | 내용 | 상태 |
|---|---|---|---|---|
| 1 | **목록 매칭** | Lexicon Track Matcher, beatsperyear Dig | "아티스트 - 제목" 목록(신청곡, 남의 트랙리스트)을 붙여 넣으면 내 라이브러리와 맞춰 보고, 가진 곡은 플레이리스트로, 없는 곡은 구매 링크로 | **완료** ([07-track-matcher.md](07-track-matcher.md)) |
| 2 | **스마트 크레이트** | Lexicon, Serato Smart Crates, beatsperyear Crates | 장르·BPM·키·에너지·추가 시기·재생 수 규칙으로 자동 플레이리스트 | **완료** ([08-smart-crates.md](08-smart-crates.md)) |
| 3 | **중복 곡 큐 옮기기** | Rekordcloud | 지울 후보의 핫큐·태그를 남길 파일로 합쳐 Rekordbox XML로 내보냄. 지금은 무손실 우선 규칙 때문에 핫큐 많은 MP3가 지울 후보가 될 수 있다(예시의 Velvet Window) | **완료** ([02-gig-check.md](02-gig-check.md) 추가 절) |
| 4 | **태그·장르 정리** | Lexicon, beaTunes | 대소문자, 홍보 문구, 번호 접두어, 믹스명 분리, 깨진 글자, 장르 표기 통일(`lib/genre` 재사용) | **완료** ([09-tag-tidy.md](09-tag-tidy.md)) |
| 5 | **오디오 기반 에너지 레벨** | Mixed In Key, Lexicon | 지금은 장르·BPM 추정. Set builder 품질을 좌우한다 | 1차 완료(M7, 보정 전 추정값) |
| 6 | **다른 앱 형식으로 쓰기** | Lexicon, DJCU | Traktor NML·Serato·VirtualDJ 쓰기(지금은 Rekordbox XML만) | **완료** ([10-traktor-serato-export.md](10-traktor-serato-export.md)). Serato는 크레이트만 |
| 7 | **전환 큐를 넣은 셋 내보내기** | DJ.Studio | Set builder의 믹스 지점을 핫큐로 넣어 Rekordbox XML로 | **완료** ([03-set-builder.md](03-set-builder.md) 추가 절) |

## 있으면 좋은 것 (중)
- 믹스 궁합 점수 0–100과 사용자 규칙(Lexicon Mixable Tracks)
- 프레이즈 감지(rekordbox 7, DJ.Studio), 오토 큐 템플릿(Lexicon)
- 키·에너지를 파일 태그에 다시 쓰기(Mixed In Key): MP3·FLAC·WAV·AIFF 사본 및 일괄 ZIP 저장 구현, DJ 앱에서 직접 확인은 남음
- 오디오 지문 기반 중복 찾기(Lexicon, beaTunes)
- 깨진 경로·어느 플레이리스트에도 없는 곡 찾기(Lexicon)
- 플레이리스트 도구: 병합, 교차 비교, 다른 목록에 없는 곡(Lexicon)
- 연말 결산 공유 카드, B2B 크레이트 비교, 대체곡 찾기(Track twins) — beatsperyear
- Tap BPM, BPM→ms 계산기 — brizm (아주 쉬움)
- 매시업 탐색과 2덱 미리듣기(Mixed In Key), 전환 미리듣기(DJ.Studio, WebAudio)

## 제외 (원칙과 맞지 않음)
클라우드 백업·동기화, 스트리밍 서비스 연동(OAuth), DJ 프로필 페이지, 재생 차트, 트랙 ID 데이터베이스, 덱 연동 실시간 추천(Lexicon Ghost Curator), 믹스 렌더링·업로드.

## 확인하지 못한 것
- Rekord Buddy·DJCU는 2025년 이후 공식 자료가 없어 리뷰 글로만 확인했다.
- tunebat, Mixed In Key Energy Level 페이지는 접속이 막혀 검색 요약으로만 확인했다.
- Serato의 "관련 곡 추천" 기능은 찾지 못했다(Smart Crates만 확인).

## 출처
- Mixed In Key https://mixedinkey.com/features/ · Platinum Notes https://mixedinkey.com/platinum-notes/
- Lexicon https://www.lexicondj.com/features · /manual/track-matcher · /manual/mixable-tracks · /manual/ghost-curator
- Rekordcloud https://rekord.cloud/wiki/health-checks (rekord.cloud/features → lexicondj.com 리다이렉트)
- DJ.Studio https://dj.studio/ · https://help.dj.studio/en/articles/8842722-export-mix-to-rekordbox
- beaTunes https://www.beatunes.com/en/ · rekordbox https://rekordbox.com/en/support/faq/operation-hints-7/
- Serato https://support.serato.com/hc/en-us/articles/360001447715-Library-Smart-Crates
- songdata https://songdata.io/spotify-playlist-analysis
- 리뷰(미확인): https://www.digitaldjtips.com/reviews/rekord-buddy/ · https://www.digitaldjtips.com/reviews/dj-conversion-utility-4-0/
