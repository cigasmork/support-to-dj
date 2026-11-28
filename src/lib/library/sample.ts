/**
 * 라이브러리 파일이 없어도 써 볼 수 있게 만드는 가상의 Rekordbox XML.
 * 고정 시드 난수라 매번 같은 결과가 나온다. 곡과 아티스트 이름은 모두 지어낸 것이다.
 */
const WORDS_A = ['Velvet', 'Concrete', 'Lunar', 'Signal', 'Paper', 'Iron', 'Hollow', 'Neon', 'Salt', 'Amber', 'Static', 'Glass', 'Quiet', 'Copper', 'Midnight', 'Delta'];
const WORDS_B = ['Tide', 'Motion', 'Room', 'Garden', 'Theory', 'Lines', 'Engine', 'Bloom', 'Echo', 'Harbour', 'Grid', 'Rain', 'Circuit', 'Drift', 'Pulse', 'Window'];
const ARTISTS = ['Mara Kell', 'Teo Vance', 'Odd Lantern', 'Siv', 'Rune & Ola', 'Kaito Mori', 'Ines Vale', 'Low Orbit', 'Juna Park', 'Dexa', 'Hollis Grey', 'Seo-yeon'];
const GENRES: [string, number, number][] = [
  ['Deep House', 120, 124],
  ['Tech House', 124, 128],
  ['Techno', 128, 134],
  ['Melodic House', 120, 124],
  ['Minimal', 123, 127],
  ['Disco', 112, 120],
];
// 24개 키 전부. 하우스·테크노는 단조가 많아서 단조를 두 번 넣는다.
const MINOR = ['Am', 'Em', 'Bm', 'F#m', 'C#m', 'G#m', 'Ebm', 'Bbm', 'Fm', 'Cm', 'Gm', 'Dm'];
const MAJOR = ['C', 'G', 'D', 'A', 'E', 'B', 'F#', 'Db', 'Ab', 'Eb', 'Bb', 'F'];
const KEYS = [...MINOR, ...MINOR, ...MAJOR];
const LABELS = ['Night Shift Records', 'Tidal Works', 'Grey Matter', 'Small Hours', 'Analog Room'];

interface Special {
  title: string;
  artist: string;
  genre?: string;
  bpm?: number;
  key?: string;
  secs: number;
  ext?: string;
  bitrate?: number;
  /** 파일 크기를 이 비트레이트로 계산(가짜 320 흉내) */
  sizeKbps?: number;
  mix?: string;
  file?: string;
  plays?: number;
  rating?: number;
  added?: string;
  cues?: number;
  noGrid?: boolean;
  /** 비트그리드 첫 박 위치(초). 같은 곡이라도 파일마다(MP3 인코더 지연 등) 조금 다르다 */
  gridStart?: number;
  comment?: string;
}

const SPECIALS: Special[] = [
  // 0~2: 같은 곡이 세 파일(WAV, 320 Extended, 192 feat. 표기)
  { title: 'Copper Harbour', artist: 'Mara Kell', genre: 'Deep House', bpm: 122, key: 'Fm', secs: 402, ext: 'wav', mix: 'Original Mix', cues: 4, plays: 6 },
  { title: 'Copper Harbour (Extended Mix)', artist: 'Mara Kell', genre: 'Deep House', bpm: 122, key: 'Fm', secs: 431, plays: 14, cues: 2 },
  { title: 'Copper Harbour feat. Siv', artist: 'Mara Kell', genre: 'Deep House', bpm: 122, key: 'Fm', secs: 402, bitrate: 192, plays: 2 },
  // 3: BPM 절반으로 잡힘
  { title: 'Half Step Engine', artist: 'Low Orbit', genre: 'Tech House', bpm: 63, key: 'Gm', secs: 365, cues: 4, plays: 11 },
  // 4: BPM 두 배로 잡힘
  { title: 'Double Window', artist: 'Juna Park', genre: 'Deep-House', bpm: 244, key: 'Eb', secs: 388, cues: 3, plays: 4 },
  // 5: BPM 없음(분석 안 됨)
  { title: 'Unanalysed Bloom', artist: 'Ines Vale', genre: 'Techno', secs: 341, key: '', plays: 0 },
  // 6: 태그는 320인데 파일 크기는 128kbps
  { title: 'Paper Signal', artist: 'Dexa', genre: 'Techno', bpm: 131, key: 'Am', secs: 356, sizeKbps: 128, cues: 4, plays: 19 },
  // 7: 정보 부족(아티스트·장르 없음, 제목이 파일 이름)
  { title: 'Track 07', artist: '', bpm: 125, key: 'Dm', secs: 312, file: 'Track 07', plays: 1 },
  // 8: 아끼는 곡인데 거의 안 틂
  { title: 'Amber Lines', artist: 'Hollis Grey', genre: 'Melodic House', bpm: 121, key: 'C#m', secs: 444, rating: 255, plays: 0, added: '2019-03-14', cues: 5 },
  // 9: 비트그리드 없음
  { title: 'Gridless Tide', artist: 'Kaito Mori', genre: 'Minimal', bpm: 126, key: 'Bbm', secs: 377, noGrid: true, plays: 5 },
  // 10: 128kbps
  { title: 'Quiet Motion (Radio Rip)', artist: 'Odd Lantern', genre: 'Disco', bpm: 116, key: 'G', secs: 298, bitrate: 128, plays: 22 },
  // 11~12: 같은 편집본 두 파일. 남길 WAV에는 큐가 없고, 지울 MP3에 핫큐 4개(시작점이 26ms 늦음) → 큐 옮기기 예시
  { title: 'Neon Ferry', artist: 'Juna Park', genre: 'Tech House', bpm: 125, key: 'Am', secs: 388, ext: 'wav', plays: 2, added: '2025-02-10' },
  { title: 'Neon Ferry', artist: 'Juna Park', genre: 'Tech House', bpm: 125, key: 'Am', secs: 388, plays: 19, cues: 4, rating: 204, gridStart: 0.146, added: '2023-06-01' },
  // 13~17: 태그 정리 예시(전부 대문자, 트랙 번호, 홍보 코멘트, 제목 속 아티스트·ft, 깨진 글자, 홍보 URL, 장르 표기 제각각)
  { title: 'VELVET HORIZON (EXTENDED MIX)', artist: 'KAITO MORI', genre: 'TECH HOUSE', bpm: 126, key: 'Dm', secs: 402, plays: 4, cues: 3 },
  { title: '03 - Glass Harbour', artist: 'Siv', genre: 'tech-house', bpm: 124, key: 'F', secs: 371, plays: 2, cues: 2, comment: 'Purchased at Beatport.com' },
  { title: 'Siv - Night Glass ft Ines Vale', artist: 'Siv', genre: 'Techno ', bpm: 130, key: 'Bbm', secs: 398, plays: 6, cues: 4 },
  { title: 'CafÃ© Lights (Free Download)', artist: 'RÃ¶yksopp Tribute', genre: 'Deep-House', bpm: 120, key: 'Ab', secs: 412, plays: 1 },
  { title: 'Lower Ground (www.promo-dl.net)', artist: 'Dexa', genre: 'techno', bpm: 132, key: 'Em', secs: 355, plays: 9, cues: 4, comment: 'Energy 7' },
];

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

export function sampleRekordboxXml(count = 160): string {
  let seed = 20261128;
  const rnd = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)];

  const tracks: string[] = [];
  for (let i = 1; i <= count; i++) {
    const [genre, lo, hi] = pick(GENRES);
    const bpm = (lo + Math.floor(rnd() * (hi - lo + 1))).toFixed(2);
    const title = `${pick(WORDS_A)} ${pick(WORDS_B)}`;
    const artist = pick(ARTISTS);
    const secs = 300 + Math.floor(rnd() * 240);
    const year = 2012 + Math.floor(rnd() * 14);
    const month = 1 + Math.floor(rnd() * 12);
    const added = `${Math.max(year, 2018)}-${String(month).padStart(2, '0')}-${String(1 + Math.floor(rnd() * 28)).padStart(2, '0')}`;
    const lossless = rnd() < 0.3;
    const bitrate = lossless ? 1411 : rnd() < 0.12 ? 192 : 320;
    const ext = lossless ? (rnd() < 0.5 ? 'wav' : 'aiff') : 'mp3';
    const plays = Math.floor(rnd() * rnd() * 40);
    const rating = [0, 0, 51, 102, 153, 204, 255][Math.floor(rnd() * 7)];
    const key = rnd() < 0.06 ? '' : pick(KEYS);
    const beat = 60 / Number(bpm);
    const first = 0.05 + rnd() * 0.3;
    const cues = rnd() < 0.7
      ? [0, 32, 64, 128]
          .map((b, n) => `<POSITION_MARK Name="" Type="0" Start="${(first + b * 4 * beat).toFixed(3)}" Num="${n}" Red="40" Green="226" Blue="20"/>`)
          .join('')
      : '';
    const path = `file://localhost/Users/dj/Music/${encodeURIComponent(`${artist} - ${title}`)}.${ext}`;
    tracks.push(
      `<TRACK TrackID="${i}" Name="${esc(title)}" Artist="${esc(artist)}" Album="" Genre="${genre}" Kind="${ext.toUpperCase()} File" ` +
        `Size="${secs * bitrate * 125}" TotalTime="${secs}" Year="${year}" AverageBpm="${bpm}" DateAdded="${added}" BitRate="${bitrate}" ` +
        `SampleRate="44100" Comments="" PlayCount="${plays}" Rating="${rating}" Location="${path}" Tonality="${key}" Label="${esc(pick(LABELS))}" Mix="Original Mix">` +
        `<TEMPO Inizio="${first.toFixed(3)}" Bpm="${bpm}" Metro="4/4" Battito="1"/>${cues}</TRACK>`,
    );
  }
  // Gig check 항목이 하나씩은 잡히도록 일부러 문제를 넣은 곡들(맨 뒤에 붙여서 위 곡들은 그대로 둔다)
  const special = SPECIALS.map((s, k) => {
    const id = count + 1 + k;
    const ext = s.ext ?? 'mp3';
    const br = s.bitrate ?? (ext === 'mp3' ? 320 : 1411);
    const size = Math.round(s.secs * (s.sizeKbps ?? br) * 125);
    const bpm = s.bpm ? s.bpm.toFixed(2) : '0.00';
    const beat = s.bpm ? 60 / s.bpm : 0.5;
    const g0 = s.gridStart ?? 0.12;
    const grid = s.bpm && !s.noGrid ? `<TEMPO Inizio="${g0.toFixed(3)}" Bpm="${bpm}" Metro="4/4" Battito="1"/>` : '';
    const cues = Array.from({ length: s.cues ?? 0 }, (_, n) =>
      `<POSITION_MARK Name="" Type="0" Start="${(g0 + n * 32 * 4 * beat).toFixed(3)}" Num="${n}" Red="40" Green="226" Blue="20"/>`,
    ).join('');
    const path = `file://localhost/Users/dj/Music/${encodeURIComponent(s.file ?? `${s.artist} - ${s.title}`)}.${ext}`;
    return (
      `<TRACK TrackID="${id}" Name="${esc(s.title)}" Artist="${esc(s.artist)}" Album="" Genre="${esc(s.genre ?? '')}" Kind="${ext.toUpperCase()} File" ` +
      `Size="${size}" TotalTime="${s.secs}" Year="2021" AverageBpm="${bpm}" DateAdded="${s.added ?? '2025-09-02'}" BitRate="${br}" ` +
      `SampleRate="44100" Comments="${esc(s.comment ?? '')}" PlayCount="${s.plays ?? 3}" Rating="${s.rating ?? 0}" Location="${path}" Tonality="${s.key ?? ''}" Label="" Mix="${esc(s.mix ?? '')}">` +
      `${grid}${cues}</TRACK>`
    );
  });
  tracks.push(...special);
  const total = count + special.length;

  const ids = (from: number, n: number) =>
    Array.from({ length: n }, (_, k) => `<TRACK Key="${((from + k * 7) % count) + 1}"/>`).join('');
  const specialIds = (...nums: number[]) => nums.map((k) => `<TRACK Key="${count + 1 + k}"/>`).join('');

  return `<?xml version="1.0" encoding="UTF-8"?>
<DJ_PLAYLISTS Version="1.0.0">
<PRODUCT Name="rekordbox" Version="7.0.0" Company="AlphaTheta"/>
<COLLECTION Entries="${total}">${tracks.join('\n')}</COLLECTION>
<PLAYLISTS><NODE Type="0" Name="ROOT" Count="2">
<NODE Type="0" Name="Gigs" Count="2">
<NODE Name="Friday Warmup" Type="1" KeyType="0" Entries="18">${ids(3, 18)}</NODE>
<NODE Name="Peak Time" Type="1" KeyType="0" Entries="26">${ids(11, 20)}${specialIds(3, 6, 10, 1)}${ids(150, 2)}</NODE>
</NODE>
<NODE Name="New Arrivals" Type="1" KeyType="0" Entries="${30 + SPECIALS.length}">${ids(40, 30)}${specialIds(...SPECIALS.map((_, k) => k))}</NODE>
</NODE></PLAYLISTS>
</DJ_PLAYLISTS>`;
}
