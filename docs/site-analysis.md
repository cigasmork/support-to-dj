# 경쟁/참고 사이트 기능 분석 — brizm.dev · beatsperyear.com

- 분석일: 2026-11-28
- 도구: Craft Anything 0.6.1 (Deep mode, 헤드리스 Chrome, 로그인 없는 새 프로필)
- 범위: 공개 페이지 렌더링, 로드된 JS 번들 정적 분석, 스토리지 키 이름(값은 읽지 않음), 메뉴 상태 캡처
- 하지 않은 것: 로그인, 결제, 폼 제출, 실제 오디오 파일 처리
- 표기: **[관찰]** 화면이나 바이트에서 직접 확인 / **[도출]** 코드 분석으로 확인 / **[추론]** 판단

---

## 1. brizm.dev — "Studio-Grade Audio Tools for DJs & Producers"

### 1.1 한 줄 요약
브라우저 안에서 ML 모델(ONNX, WebGPU 또는 WASM)로 도는 **오디오 도구 34개**를 무료로 주는 툴킷입니다. 로컬 처리보다 높은 품질이나 더 많은 스템이 필요할 때 쓰는 **서버 처리 "Cloud Assist"를 분 단위로 판매**하는 구조입니다.

### 1.2 도구 목록 [관찰]
| 카테고리 | 도구 (URL 경로) |
|---|---|
| **TEMPO & RHYTHM** | BPM Finder `/bpm-finder/`, Tap BPM `/tap-bpm/`, BPM to ms `/bpm-to-ms/`, Metronome `/metronome/`, Drum Machine `/drum-machine/` (808 스텝 시퀀서, 장르 프리셋, 스윙, WAV 내보내기) |
| **PITCH & HARMONY** | Key Finder `/key-finder/` (자체 CNN, Camelot 코드), BPM & Key Finder `/bpm-and-key-finder/`, Pitch Detector `/pitch-detector/` (마이크 실시간), Camelot Wheel `/camelot-wheel/`, Circle of Fifths `/circle-of-fifths/`, Pitch Shifter `/pitch-shifter/` (타임스트레치), Chord Detector `/chord-detector/` |
| **STEMS & SEPARATION** (WebGPU) | Vocal Remover `/vocal-remover/`, Karaoke Maker `/karaoke-maker/` (녹음과 이펙트 포함), Acapella Extractor `/acapella-extractor/`, Instrumental Maker `/instrumental-maker/`, Stem Splitter `/stem-splitter/` (보컬/드럼/베이스/기타), Mashup Maker `/mashup-maker/`, Audio to MIDI `/audio-to-midi/` (폴리포닉, 피아노롤, .mid) |
| **EDIT & ANALYZE** | Song Analyzer `/song-analyzer/`, Mix Analyzer `/mix-analyzer/` (DJ 믹스 트랜지션 채점), Playlist Analyzer for Spotify `/spotify-playlist-analyzer/`, Audio Cutter `/audio-cutter/`, MP3 Cutter `/mp3-cutter/` (재인코딩 없음), Audio Converter `/convert/` (11개 포맷), Auto-Master `/auto-master/` (8단계 체인, EDM 튜닝), LUFS Checker `/lufs-checker/` (BS.1770-4, 트루피크), Loudness Penalty `/loudness-penalty/` (6개 플랫폼), Spectrum Analyzer `/spectrum-analyzer/` (실시간 FFT), Lossless Checker `/lossless-audio-checker/` |
| **AUDIO REPAIR** | Remove Noise `/remove-background-noise/`, Remove Echo `/remove-echo/`, Audio Enhancer `/audio-enhancer/`, Audio Repair `/audio-repair/`, Fix AI Audio `/fix-ai-audio/` |
| **DISCOVERY** | Track ID 허브 `/trackid/`, Identify `/trackid/identify/`, DJ Set Tracklists `/trackid/sets/` (3,800개 이상, Boiler Room·Cercle 등), Top Tracks `/trackid/top-tracks/` |
| **기타** | DJ Library Manager `/dj-library/` (Rekordbox↔Traktor↔VirtualDJ 변환, 중복 찾기, 무손실 검사), Learn `/learn/` (15강, 연주 가능한 레슨), Library `/library/`, Dashboard `/dashboard/`, Pricing `/pricing/`, Blog, About(`/technology/`) |

공통 UI [관찰]: 왼쪽에 접을 수 있는 사이드바(카테고리 아코디언), 상단 메뉴(Vocal Remover / BPM / Key / Track ID / Cloud Assist / Pricing / Feedback), 다크/라이트 토글, 언어 선택, "Recent tracks" 버튼, FAQ 아코디언(`<details>`), schema.org FAQPage JSON-LD(SEO용).

### 1.3 처리 엔진 — Vocal Remover 기준 [도출]
- **모델**: HuggingFace `Brizm/audio-models` 저장소의 `UVR-MDX-NET-Voc_FT_fp16.onnx`(Quality, 약 32MB)와 `UVR_MDXNET_1_9703_fp16.onnx`(Fast, 약 14MB). 처음 쓸 때 내려받고 cacheKey로 캐시합니다.
- **실행**: `new Worker('/static/vocal-worker.js', {type:'module'})`에서 ONNX Runtime Web으로 추론합니다.
- **디바이스 선택**: `navigator.gpu.requestAdapter()`를 3초 타임아웃으로 시도해 **WebGPU → WASM(CPU)** 순서로 내려갑니다. 모바일은 GPU와 CPU를 따로 구분합니다. GPU 워치독은 45초 동안 진행이 없으면 재시도합니다.
- **처리 모드 라벨**: `webgpu`(GPU로 로컬 처리), `wasm`(CPU로 로컬 처리), `server`(Cloud Assist, 처리 후 업로드 삭제), `cloud-free`.
- **오디오 I/O**: `/static/vendor/ffmpeg-core.wasm`(ffmpeg.wasm), `true-peak.js`, `resample.js`.
- **다운로드 설정**: localStorage `dl_format_pref`, `dl_mp3_bitrate`, `dl_aac_bitrate`, `dl_bits`.

### 1.4 트랙 공유와 저장 [도출]
- IndexedDB `tunelab-tracks`(store `tracks`, keyPath `audio_hash`, index `lastUsedAt`)와 `BroadcastChannel('tunelab-tracks')`로 **한 번 올린 파일을 모든 도구가 함께 씁니다**("No re-uploading between tools"). 해시 계산에는 `crypto.subtle.digest('SHA-256')`을 씁니다.
- OPFS(`window.opfsStore`)에 임시 결과를 보관하고 1시간 뒤 정리합니다.
- 로그인(쿠키 `tunelab_logged_in=1`) 상태면 `POST /api/tracks/sync`, `GET /api/tracks`로 최근 트랙 메타를 클라우드에 동기화합니다. `brizm_cloud_sync_off`로 끌 수 있습니다.
- 그 밖의 키: `theme`, `tunelab-lang`, `tunelab-sidebar`, `tunelab_session_id`, `tl_sid`/`tl_did`/`tl_events`(분석), `tl_plan_status_v1`(세션), `__route_override:*`.
- 코드 내부 이름이 `tunelab`인 점과 `/static/tunelab-logo-52.png`로 보아 **이전 브랜드명이 TuneLab**인 것으로 보입니다. [추론]

### 1.5 Cloud Assist (유료 서버 처리) [도출]
```
POST /api/turbo/init {tool, filename, size_bytes, session_id, audio_duration_sec, phase, model, run_id}
  → { job_id, upload_url, tool_weight }
XHR PUT upload_url  (presigned 업로드)
GET  /api/turbo/status?job_id=…   (폴링)
POST /api/turbo/cancel {job_id}   (200=취소됨, 409=이미 끝남)
GET  /api/wallet/status           (남은 분 / 플랜)
GET  /static/turbo-requirements.json (도구별 요구사항)
```
헤더 `X-Brizm-Client: 1`.

### 1.6 인증 [도출]
- `GET /api/auth/me`(로그아웃 상태면 401, 세션당 한 번만 확인 `tl_auth_checked`)
- `POST /api/auth/google`, `/api/auth/discord`(HEAD로 사용 가능한지 확인), `/api/auth/telegram`(Telegram Login 위젯), `/api/auth/magic-link`와 `/api/auth/verify`(이메일과 6자리 코드)

### 1.7 요금제 [관찰]
| 플랜 | 가격 | Cloud 분 | 스템 | 최대 길이 | 동시 작업 | 비고 |
|---|---|---|---|---|---|---|
| Free | $0 | 가입 시 15분(1회) | 2 | 10분 | 1 | FLAC |
| Starter | $9.99/월 | 60/월 | 4 | 10분 | 1 | WAV, AIFF |
| Producer | $19.99/월 | 300/월 | 6 | 20분 | 2 | 우선 처리 |
| Studio | $39.99/월 | 750/월 | 6 | 30분 | 4 | 상업 라이선스 |
| Studio Pass | $7.99 1회 | 30 | 6 | 30분 | 4 | 구독 없음 |

연간 결제는 20% 할인입니다. 결제는 **Stripe Managed Payments**(Link가 merchant of record)이고 환불은 없습니다. Cloud 결과는 구독자 30일, 그 외 24시간 보관합니다. Developer API(`developers.brizm.dev`)는 Coming Soon이며 프리뷰 가격은 Free/$29/$99/$499/Enterprise입니다.

### 1.8 분석·인프라 [도출]
Cloudflare 위에서 돕니다(`/cdn-cgi/zaraz/s.js`, Cloudflare Web Analytics beacon). 자체 이벤트 수집은 `POST /api/events`(sendBeacon 사용)와 `/api/signals`(오프라인 큐 `tunelab_signals_queue`)입니다. 정적 자산 버전 쿼리는 `?v=877469c3`, 페이지별 번들은 `home-<hash>-bundle.js`, `acapella-extractor-<hash>-bundle.js` 형식이고 공통 스크립트는 `common.js`입니다. 프레임워크 없이 서버 렌더링된 정적 HTML에 바닐라 JS를 얹은 구조로 보입니다. [추론]

### 1.9 디자인 토큰 [관찰]
다크 네이비(`--bg #0e0e24`, `--bg-deep #08081a`), 포인트 컬러 `#60a0ff`, 보조 `#a78bfa`/`#e8906a`. 스템 색은 vocals `#c9a0ff`, instrumental `#50d890`. 폰트는 Barlow Condensed(제목), DM Sans(본문), DM Mono(라벨), Ferro BC(로고). 사이드바 폭 240px, 노이즈 그레인 오버레이. 브레이크포인트는 480/600/640/767/768/900/1024입니다.

---

## 2. beatsperyear.com — "Your gig, prepped."

### 2.1 한 줄 요약
**DJ 소프트웨어 라이브러리 파일**(Rekordbox XML 등)을 브라우저에서 파싱해 키 휠, 갭 체크, 셋 빌더, 연말 결산 카드("Spotify Wrapped"의 DJ 버전) 같은 **라이브러리 중심 도구**를 줍니다. 오디오 ML이 아니라 **메타데이터 분석과 공유하기 좋은 카드**가 핵심입니다. 만든 곳은 영국 브리스톨입니다.

### 2.2 아키텍처 [도출]
- **단일 SPA**: `app.js`(약 349KB, 바닐라 JS)와 해시 라우팅입니다. `PAGES = [home, year, gig, set, keys, cues, tools, page, dj, dig, b2b, check, chart, crates, account]`.
- 경로 별칭 `PATHR`: `/key-wheel/→#keys`, `/gig-check/→#gig`, `/set-builder/→#set`, `/check-a-set/→#check`.
- 짧은 링크: `#b/<6~12자>`(Supabase RPC `get_crate`로 풀기), `#b2b/<인코딩된 crate>`.
- **독립 정적 페이지**(공용 셸 `sub.js`로 nav/footer/theme 공유): `/cues/`, `/fake-320-checker/`, `/tracklist/`, `/next/`, `/about/`, `/pro/`(현재는 홈으로 폴백됨), `/privacy`, `/terms/`, `/refunds/`, `/lab/autocue/`.
- **engine.js**(36KB): `parseRekordbox`, `parseTraktor`, `parseVirtualDJ`, `parseApple`, `parseSerato`, `parseLibrary`, `cleanXML`, `toCamelot`, `energyIn`/`addEnergy`, `checkLibrary`, `computeStats`, `sampleLibrary`.

### 2.3 지원하는 입력 [도출]
| DJ 앱 | 파일 |
|---|---|
| Rekordbox | File > Export Collection in xml (`DJ_PLAYLISTS/COLLECTION`, `POSITION_MARK`) |
| Traktor | `collection.nml` |
| VirtualDJ | `Documents/VirtualDJ/database.xml` |
| Serato | `Music/_Serato_/database V2` (바이너리), 개별 `.crate`는 Check a set용 |
| Apple Music | `Library.xml` |

라이브러리는 IndexedDB `bpy`(store `kv`, key `lib`)에 저장합니다. 파일이 없으면 "See an example"(442곡 샘플 라이브러리)로 체험할 수 있습니다.

### 2.4 기능 목록 [관찰 + 도출]
| 기능 | 라우트 | 내용 |
|---|---|---|
| **Your year** | `#year` | 11장 카드: 재생 수, 대표 BPM("I live at 124 bpm"), DJ 타입 9종(Crate Digger·Tastemaker·Selector·Genre Hopper·Tempo Traveller·Specialist·Anthem Keeper·Deep Rotation·Collector), 가장 오래된 곡 등. 테마 DARK/PAPER/OP ART/RISO, 셔플, 전체 저장(html2canvas로 PNG 만들고 Web Share로 공유) |
| **Key wheel** | `#keys`, `/key-wheel/` | SVG 카멜롯 휠(1A~12B), 탭이나 회전으로 다음에 섞을 키 고르기, BPM 입력, 오프라인 사용. **Read the room**(Empty / A few dancing / Losing them / Packed / Bring it down → 다음 곡 추천, Pro 기능, 무료는 상위 2개만) |
| **Auto cues** | `#cues`, `/cues/` | 음악 파일을 끌어다 놓으면 intro/break/drop/mix-out에 비트 단위로 핫큐를 찍습니다. Rekordbox XML이나 VirtualDJ 비트그리드를 쓰고, 스템 분리도 합니다. 무료는 월 10곡, 스템 3회(로그인하면 +10, Pro는 무제한). 큐별 Right/Wrong 평가, 패드 레이아웃, 파형 스크럽, 데모 스템(`/audio/ms-*.m4a`, `/audio/ms-wave.json`, WebAudio로 재생) |
| **320 check** | `/fake-320-checker/` | 트랙을 끌어다 놓으면 스펙트럼 컷오프로 가짜 320kbps를 찾아냅니다 |
| **Set builder** | `#set`, `/set-builder/` | 에너지 커브를 직접 그리면(shape 프리셋, 포인트 추가/삭제) 내 라이브러리에서 키가 맞는 셋을 만듭니다. 길이 선택, 셔플, 스왑, 장르 고정 |
| **Gig check** | `#gig`, `/gig-check/` | "88% gig ready". 비트레이트, 키 누락, 중복, 잘못된 BPM을 점검하고 고칠 목록을 플레이리스트로 내보냅니다 |
| **Check a set** | `#check`, `/check-a-set/` | 플레이리스트나 `.crate`를 넣으면 트랜지션 키와 BPM을 점검합니다 |
| **Crates** | `#crates` | 장르/템포/에너지/추가 시기/재생 이력/키 기준으로 자동 크레이트를 만들고 m3u를 zip으로 내보냅니다(무료 3개, Pro는 전부) |
| **Track twins** | (home 카드) | 남이 튼 곡의 대체곡 5개를 내 크레이트에서 찾습니다(같은 BPM과 인접 키) |
| **Dig** | `#dig` | "Artist - Title" 목록을 붙여 넣으면 이미 가진 곡을 표시합니다. **Tesseract.js OCR**로 스크린샷에서 트랙 목록도 뽑습니다. Beatport/Bandcamp 구매 링크를 붙입니다 |
| **B2B** | `#b2b` | 내 크레이트를 링크로 공유하고(`put_crate` RPC가 짧은 코드를 줌) 상대 라이브러리와 비교합니다. B2B 셋 준비용 |
| **Tracklist maker** | `/tracklist/` | 재생 이력에서 타임스탬프가 붙은 트랙리스트를 만들어 바로 게시합니다 |
| **DJ page** | `#page`, `#dj` | `beatsperyear.com/<handle>` 프로필(믹스, 사진, 부킹 버튼, 사운드 요약)과 PDF 프레스팩. 핸들 claim과 투표(`djvote`) |
| **Played Chart** | `#chart` | 로그인한 사용자가 동의하면 artist/title/play count를 모아 "DJ들이 실제로 트는 곡" 차트를 만듭니다(RPC `played_chart`, `chart_size`, 표본 20개 미만이면 숨김) |
| **Account** | `#account` | 이메일 OTP 로그인, 라이브러리 클라우드 백업/복원, 계정 삭제(`delete_me`), 프로모 수신 동의 |
| **Tools / More** | `#tools` | 도구 허브 |

### 2.5 백엔드 — Supabase [도출]
- 프로젝트 URL은 `cloud-config.js`에 있습니다. `@supabase/supabase-js@2.119.0`을 jsDelivr에서 지연 로드합니다.
- **Auth**: `signInWithOtp`(이메일 코드, 비밀번호 없음), `verifyOtp`, `getSession`, `onAuthStateChange`, `signOut`.
- **테이블**
  - `profiles`(id, dj_name, share_plays, founder_interest …)
  - `plans`(user_id, plan, founder): `plan==='pro'`면 Pro
  - `libraries`(user_id, platform, track_count, data(zip 문자열), updated_at): **로그인 시 라이브러리 메타를 압축해 upsert하고 다른 기기에서 복원**합니다
  - `plays`(user_id, artist, title, genre, plays, bpm): 동의한 경우 상위 1,000곡을 500개씩 나눠 insert합니다
- **RPC**: `played_chart(lim)`, `chart_size`, `get_crate(c)`, `put_crate(d)`, `delete_me`.
- **폼**: Netlify Forms 형식(`form-name`, `bot-field` 허니팟)으로 `bug`, `djpage`, `djvote` 등을 루트에 `POST /` 합니다. Auto cues 얼리액세스 폼은 `/lab/autocue/`로 POST합니다(email, IG/TikTok 핸들, DJ 소프트웨어, 점수, 평가 결과). 이 형식으로 보아 **Netlify 호스팅**일 가능성이 높습니다. [추론]

### 2.6 외부 연동 [도출]
- 앨범 아트: Deezer API(JSONP, 250ms 간격 큐), MusicBrainz 검색, CoverArtArchive `front-250`. 결과는 localStorage `bpy_art_v1`에 최대 400개 캐시합니다.
- 구매 링크: Beatport 검색, Bandcamp
- 소셜: Instagram `@beatsperyear`, TikTok `@beats.per.year`
- 분석: Umami Cloud(`data-umami-event` 속성과 `track()` 이벤트 약 130종)

### 2.7 수익화 [관찰 + 도출]
- 현재 결제 SDK(Stripe/Paddle/LemonSqueezy)는 **로드되지 않았습니다**. Pro는 "coming soon, founder price 사전 등록" 상태입니다.
- Pro로 잠긴 기능: Read the room 전체, Booth 추천 전체(무료 2개), 크레이트 전체 내보내기(무료 3개), Auto cues 무제한.
- 코드에 `window.BPY_APP` 플래그가 있어 **별도 앱(모바일이나 데스크톱)** 이 있거나 준비 중인 것으로 보입니다("paid in the app now"). [추론]

### 2.8 디자인 토큰 [관찰]
라이트 페이퍼 톤(`--bg #F2F1EC`, `--surf #FFF`), 잉크 `#0E0F11`, 포인트 **라임 `#D4FF3A`**, 라일락 `#B4A6FF`, 아이스 `#9EE8FF`. 폰트는 자체 호스팅으로 Bri(본문, 가변), Cond/CondS/CondM(콘덴스드 헤드라인), IBM Plex Mono. 라운드 24px, 리소/옵아트 일러스트 스타일이고 다크 모드도 있습니다. 홈 HTML이 약 7MB로, 카드 아트와 데이터가 인라인으로 들어가 있습니다.

---

## 3. 두 사이트 비교

| 항목 | brizm.dev | beatsperyear.com |
|---|---|---|
| 핵심 입력 | **오디오 파일** | **DJ 라이브러리 파일**(XML/NML/DB) 중심, 오디오는 Auto cues와 320 check에서만 |
| 핵심 기술 | ONNX ML 모델 + WebGPU/WASM, ffmpeg.wasm | 라이브러리 파서, 카멜롯·에너지 규칙, html2canvas, OCR |
| 구조 | 도구별 정적 페이지 34개 이상(SEO 랜딩) | 단일 해시 SPA + 독립 SEO 페이지 몇 개 |
| 백엔드 | 자체 `/api/*`(Cloudflare), GPU 처리 서버 | Supabase(Auth, Postgres, RPC) |
| 로그인 | Google / Discord / Telegram / 이메일 코드 | 이메일 OTP만 |
| 수익 | Cloud Assist 분 단위 구독(Stripe) | Pro 출시 전(founder 사전 등록) |
| 프라이버시 주장 | "파일은 기기 밖으로 나가지 않음"(Cloud Assist 제외) | "Nothing uploaded"(단, 로그인하면 라이브러리 메타를 클라우드에 백업, 동의 시 재생 수 공유) |
| 바이럴 장치 | 도구 SEO, Track ID 세트 DB | 연말 카드 공유, DJ 페이지 `/<handle>`, B2B 링크, Played Chart |
| 분석 | Cloudflare Zaraz + 자체 이벤트 | Umami |

### 시사점 (support-to-dj 기획용) [추론]
1. **로컬 처리 + 유료 클라우드 폴백**(brizm)은 무료 사용자의 서버 비용을 거의 없애면서 고품질 처리를 팔 수 있는 모델입니다.
2. **라이브러리 파일 파싱**(beatsperyear)은 오디오 ML 없이도 DJ에게 바로 가치를 줍니다. 5개 DJ 앱 포맷 파서가 진입장벽 역할을 합니다.
3. 두 사이트 모두 가입 없이 바로 쓰게 하고, 클라우드 동기화나 Pro 기능은 로그인 뒤로 둡니다.
4. 바이럴 측면에서는 beatsperyear의 공유 카드, 프로필 페이지, B2B 링크 조합이 강하고, brizm은 도구별 SEO 랜딩과 FAQ JSON-LD에 투자했습니다.

---

## 4. 확인하지 못한 것
- brizm의 다른 도구(BPM/Key CNN, Chord, Audio-to-MIDI, Auto-Master, Mix Analyzer, Track ID 인식)의 모델과 엔진. 이번에는 Vocal Remover 번들만 열었습니다.
- beatsperyear Auto cues의 실제 분석 엔진. 파일을 끌어다 놓을 때 지연 로드되는 것으로 보이며, 페이지 로드 시점에는 분석 스크립트가 보이지 않았습니다.
- beatsperyear 320 check의 스펙트럼 분석 구현.
- 로그인 뒤 화면(대시보드, 계정)과 서버 응답 스키마.

## 5. 근거 (Craft Anything evidence id)
- brizm 홈 캡처 `ev_4aed5504…`, 홈 JS 분석 `ev_555243f0…`, 페이지 관찰 `ev_c958f52e…`, FAQ 상태 `ev_87d5609b…`
- brizm vocal-remover JS 분석 `ev_88b05738…`, 스크립트 저장 `ev_d0b12eb9…`, pricing 캡처 `ev_748bb540…`
- beatsperyear 홈 캡처 `ev_e1ac4a9e…`, JS 분석 `ev_e20da8e1…`, 스크립트 저장 `ev_862382e4…`
- beatsperyear /cues/ 관찰 `ev_9f5dbbd6…`, 캡처 `ev_b243ec22…`
