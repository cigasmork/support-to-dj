import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './styles.css';
import './keywheel.css';
import './gig.css';
import './set.css';
import './match.css';
import './crates.css';
import './tidy.css';
import './audio.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
