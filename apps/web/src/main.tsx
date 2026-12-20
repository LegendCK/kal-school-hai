import './zod-config.js';
import '@fontsource/noto-sans/latin-400.css';
import '@fontsource/noto-sans/latin-600.css';
import '@fontsource/noto-sans/latin-700.css';
import '@fontsource/noto-sans-devanagari/devanagari-400.css';
import '@fontsource/noto-sans-devanagari/devanagari-600.css';
import '@fontsource/noto-sans-devanagari/devanagari-700.css';
import './index.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import { AppProviders, AppRoutes } from './App.js';
import { createI18n, preferredLang, setLanguage } from './i18n.js';

const i18n = createI18n();
// Hindi, when remembered or the browser's language, loads before the first render so the page does not switch.
const ready = preferredLang() === 'hi' ? setLanguage(i18n, 'hi').catch(() => undefined) : Promise.resolve();
void ready.then(() =>
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <AppProviders i18n={i18n}>
        <BrowserRouter>
          <AppRoutes />
        </BrowserRouter>
      </AppProviders>
    </StrictMode>,
  ),
);
