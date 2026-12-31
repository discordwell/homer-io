import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { ToastProvider } from './components/Toast.js';
import { App } from './App.js';
import { initTheme } from './stores/theme.js';
import './fonts/fonts.css';
import './app.css';

// Re-applies the resolved theme and starts tracking the OS preference so
// `system` mode follows a light/dark switch without a reload.
initTheme();

// After a new version was put up, an open page asks for parts that are gone.
// Loading it anew brings the new version; what the driver did is kept.
window.addEventListener('vite:preloadError', () => { if (navigator.onLine) window.location.reload(); });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <ToastProvider>
        <App />
      </ToastProvider>
    </BrowserRouter>
  </StrictMode>,
);
