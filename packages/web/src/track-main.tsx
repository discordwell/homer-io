import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { TrackingPage } from './pages/TrackingPage.js';
import { initTheme } from './stores/theme.js';

// Customers open this on a phone, on the street, for ten seconds: only what the
// tracking page needs, without the app around it and its service worker.
initTheme();

const orderId = window.location.pathname.split('/')[2] ?? '';
createRoot(document.getElementById('root')!).render(<StrictMode><TrackingPage orderId={orderId} /></StrictMode>);
