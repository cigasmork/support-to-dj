# Traktor·Serato로 쓰기

- 작성일: 2026-11-28
- 코드: `src/lib/export/traktor.ts`, `src/lib/export/serato.ts`, `src/lib/export/formats.ts`(형식 한 곳), `src/components/ExportButtons.tsx`(공통 버튼)
- 참고: Lexicon, DJCU ([06-gap-analysis.md](06-gap-analysis.md) 6순위)

## 형식별로 담기는 것
| 형식 | 플레이리스트 | 곡 정보·태그 | 큐·비트그리드 | 가져오는 법 |
|---|---|---|---|---|
| m3u8 | ○(여러 개면 ZIP) | × | × | 플레이리스트 목록에 끌어다 놓기 |
| Rekordbox XML | ○ 폴더 포함 | ○ | ○ | 환경설정 › 고급 › rekordbox xml |
| **Traktor NML** | ○ 폴더 포함 | ○ | ○ | File › Import Another Collection (플레이리스트만이면 Import Playlist) |
| **Serato 크레이트** | ○(여러 개면 ZIP, 하위 크레이트는 `%%`) | × | × | Serato를 끄고 `_Serato_/Subcrates`에 넣기 |

Serato의 큐·비트그리드는 데이터베이스가 아니라 각 음원 파일 태그(GEOB "Serato Markers2")에 저장된다. 브라우저에서는 원본 파일을 고칠 수 없어서 Serato는 플레이리스트(크레이트)만 쓴다. 그래서 태그 정리·중복 합치기는 Rekordbox XML과 Traktor NML만 보여 준다.

## Traktor NML
- 경로: `VOLUME` + `DIR`(`/:` 구분) + `FILE`. 윈도우는 드라이브 문자, macOS 외장은 `/Volumes/<이름>`의 이름, macOS 시동 디스크는 볼륨 이름을 알 수 없어서 기본 `Macintosh HD`. 내보낸 뒤 안내에서 디스크 이름을 고쳐 다시 받을 수 있다(브라우저에 기억).
- Traktor 라이브러리에서 읽은 곡은 원래 볼륨 이름을 기억해 두었다가(`Track.volume`) 그대로 쓴다 → NML → NML 왕복 시 플레이리스트 키가 그대로.
- 키: `MUSICAL_KEY VALUE`(0~11 장조, 12~23 단조)와 `INFO KEY`(음이름). 파서의 표를 거꾸로 써서 24개 키 왕복을 테스트.
- 큐: `CUE_V2` TYPE 0 큐 / 1 페이드인 / 2 페이드아웃 / 3 로드 / 4 그리드 / 5 루프(LEN). 핫큐 0~7, 메모리 큐 -1. 시간은 ms.
- 별점 RANKING = 별×51, 날짜 `YYYY/M/D`, 비트레이트 bps, 파일 크기 KB.

## Serato 크레이트
- `vrsn "1.0/Serato ScratchLive Crate"` + 열 정보(osrt/ovct) + `otrk { ptrk 경로 }`. 문자열 UTF-16BE.
- 경로는 음악이 있는 드라이브 루트 기준(`Users/dj/Music/a.mp3`, `D:/Music/a.mp3` → `Music/a.mp3`). 곡이 여러 드라이브에 있으면 안내한다.
- 파일 이름: `<폴더>%%<하위>%%<이름>.crate`.

## 화면
모든 내보내기(Gig check 항목·중복 합치기, Set builder, 크레이트 하나/여러 개, 목록 매칭, 태그 정리)를 `ExportButtons` 하나로 바꿨다. 라이브러리 앱의 형식이 맨 앞에 오고, 내려받은 뒤 파일 이름·곡 수·가져오는 법을 보여 준다.

## 확인 필요
- 실제 Traktor에서 Import Another Collection으로 큐·태그가 합쳐지는지, 실제 Serato에서 크레이트가 보이는지 직접 확인해야 한다(앱을 여기서 실행할 수 없음).
