import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
// 글꼴은 앱에 포함한다(OFL-1.1, public/licenses). 외부 글꼴 서버에 접속하지 않게.
// 글자 묶음별로 나뉜 글꼴이라 화면에 쓰인 글자만 받는다
import 'pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css';
import './styles.css';
import './library.css';
import './keywheel.css';
import './gig.css';
import './set.css';
import './match.css';
import './crates.css';
import './tidy.css';
import './audio.css';
import './touch.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
