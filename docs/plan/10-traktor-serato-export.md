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

## Rekordbox → Traktor 실사용 테스트 (2026-11-30 ~ 12-01)

- Rekordbox에서 직접 만든 한 곡의 핫 큐 A·B·C를 XML → Crate Reader NML → Traktor 가져오기 및 NML 재내보내기로 확인했다. 세 큐의 이름, 위치, 종류와 파일의 번호 0·1·2가 보존됐다. Traktor 화면에는 1·2·3으로 표시됐고, 사용자가 각각 눌러 해당 위치로 이동하는 것을 확인했다. 이 결과는 한 곡과 일반 핫 큐 3개에 한정된다.
- 별도 가변 그리드 곡은 Rekordbox의 마커 619개와 Traktor의 AutoGrid 619개 위치가 일치했으나 마커별 BPM은 달랐다. 수정 후보를 재내보낸 NML과 비교했을 때 평균 차이는 1.836254 BPM, 최대 9.096161 BPM이었다. 당시 실제 가져온 후보의 경로가 확정되지 않아 이 수치의 입력 파일 동일성은 미확인이다. 마커별 BPM 수치 일치 작업은 더 진행하지 않기로 했다. 실제 음원과 그리드의 청취 정합성은 확인하지 않았으므로 사용 시 확인하고 필요하면 수동으로 수정한다.
- 고정 BPM 곡은 Rekordbox 108.00, Traktor 108.000656 BPM이었다. 변환된 메모리 큐 3개의 이름과 시간은 파일 비교에서 일치했다. Rekordbox에서 직접 만든 메모리 큐가 핫 큐와 구분되어 변환되는지는 미검증이다.
- 테스트 XML·NML과 음원에는 개인 라이브러리 정보나 경로가 포함될 수 있어 저장소에는 포함하지 않는다.

## 확인 필요
- 실제 Traktor에서 Import Another Collection으로 기존 컬렉션의 큐·태그가 합쳐지는지, 실제 Serato에서 크레이트가 보이는지는 별도 확인이 필요하다.
