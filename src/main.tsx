import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
// 글꼴은 앱에 포함한다(OFL-1.1, public/licenses). 외부 글꼴 서버에 접속하지 않게.
import '@fontsource/space-grotesk/400.css';
import '@fontsource/space-grotesk/500.css';
import '@fontsource/space-grotesk/700.css';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/600.css';
import './styles.css';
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
