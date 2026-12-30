import { useState } from 'react';
import { PLATFORM_LABEL, type Platform } from '../lib/library/types';

const APP_KEY = 'intro-app';

const APPS: { id: Platform; file: string; steps: string[] }[] = [
  {
    id: 'rekordbox',
    file: '.xml 파일',
    steps: ['Rekordbox에서 File › Export Collection in xml format을 누르세요.', '저장한 .xml 파일을 아래에 넣으세요.'],
  },
  {
    id: 'traktor',
    file: 'collection.nml',
    steps: ['Traktor에서 Track Collection을 우클릭 › Export the Collection을 누르세요.', '저장한 collection.nml을 아래에 넣으세요.'],
  },
  {
    id: 'serato',
    file: 'database V2 · .crate (여러 개 동시에 가능)',
    steps: [
      '음악 폴더 안의 _Serato_ 폴더를 여세요.',
      '"database V2" 파일을 아래에 넣으세요.',
      '플레이리스트도 읽으려면 Subcrates 폴더의 .crate 파일을 함께 골라 넣으세요.',
    ],
  },
  {
    id: 'virtualdj',
    file: 'database.xml',
    steps: ['문서 폴더 안의 VirtualDJ 폴더를 여세요.', 'database.xml을 아래에 넣으세요.'],
  },
  {
    id: 'apple',
    file: 'Library.xml',
    steps: ['음악 앱에서 파일 › 보관함 › 보관함 내보내기를 누르세요.', '저장한 Library.xml을 아래에 넣으세요.'],
  },
];

function savedApp(): Platform | undefined {
  try {
    const v = localStorage.getItem(APP_KEY);
    return APPS.find((a) => a.id === v)?.id;
  } catch {
    return undefined;
  }
}

/** 고른 앱(다음에 와도 기억한다)과 그 앱에서 넣을 파일 */
export function useIntroApp() {
  const [app, setApp] = useState(savedApp);
  const pick = (id: Platform) => {
    setApp(id);
    try {
      localStorage.setItem(APP_KEY, id);
    } catch {
      /* 저장 못 해도 이번에는 쓴다 */
    }
  };
  return { app, pick, file: APPS.find((a) => a.id === app)?.file };
}

/** 쓰는 앱을 고르면 그 앱에서 파일을 꺼내는 방법만 보여 준다 */
export function IntroGuide({ app, onPick }: { app: Platform | undefined; onPick: (id: Platform) => void }) {
  const chosen = APPS.find((a) => a.id === app);
  return (
    <section className="guide">
      <h2 id="guide-title">어떤 앱을 쓰세요?</h2>
      <div className="guide-apps" role="group" aria-labelledby="guide-title">
        {APPS.map((a) => (
          <button key={a.id} className={a.id === app ? 'on' : ''} aria-pressed={a.id === app} onClick={() => onPick(a.id)}>
            {PLATFORM_LABEL[a.id]}
          </button>
        ))}
      </div>
      <div aria-live="polite">
        {chosen ? (
          <ol className="guide-steps">
            {chosen.steps.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ol>
        ) : (
          <p className="muted small">고르면 라이브러리 파일을 꺼내는 방법을 알려 드려요. 파일이 이미 있으면 바로 아래에 넣으세요.</p>
        )}
      </div>
    </section>
  );
}
