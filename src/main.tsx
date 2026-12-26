import {createRoot} from 'react-dom/client';
import {installPacketGuard} from './services/packetGuard';
import App from './App.tsx';
import './index.css';

import { BUILTIN_ENGINE_URL } from './types/pipestream';

installPacketGuard();

// Clear dead-mirror LocalStorage locks (chocolatemoo53 / nadeko / adminforge)
if (typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
  try {
    const DEAD_MIRRORS = ['chocolatemoo53', 'nadeko', 'adminforge'];
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      if (!key) continue;
      const val = localStorage.getItem(key) || '';
      if (DEAD_MIRRORS.some((m) => key.toLowerCase().includes(m) || val.toLowerCase().includes(m))) {
        if (key === 'pipestream_settings_v1') {
          const parsed = JSON.parse(val) as Record<string, unknown>;
          if (
            typeof parsed.activeInstanceUrl === 'string' &&
            DEAD_MIRRORS.some((m) => (parsed.activeInstanceUrl as string).toLowerCase().includes(m))
          ) {
            parsed.activeInstanceUrl = BUILTIN_ENGINE_URL;
          }
          if (
            typeof parsed.customInstanceUrl === 'string' &&
            DEAD_MIRRORS.some((m) => (parsed.customInstanceUrl as string).toLowerCase().includes(m))
          ) {
            parsed.customInstanceUrl = '';
          }
          localStorage.setItem(key, JSON.stringify(parsed));
        } else {
          localStorage.removeItem(key);
        }
      }
    }
  } catch {
    // ignore storage errors
  }
}

// Force-unregister old sw-guard.js / stale Service Worker caches so <video> Range requests bypass SW
if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
  const SW_RESET_FLAG = 'pipestream_sw_reset_v3';
  const alreadyReset = (() => {
    try {
      return localStorage.getItem(SW_RESET_FLAG) === '1';
    } catch {
      return false;
    }
  })();

  navigator.serviceWorker
    .getRegistrations()
    .then(async (registrations) => {
      for (const registration of registrations) {
        const scriptUrl =
          registration.active?.scriptURL ||
          registration.waiting?.scriptURL ||
          registration.installing?.scriptURL ||
          '';
        if (!alreadyReset || scriptUrl.includes('sw-guard.js')) {
          await registration.unregister().catch(() => {});
        } else {
          await registration.update().catch(() => {});
        }
      }
      if (!alreadyReset && typeof caches !== 'undefined') {
        const keys = await caches.keys().catch(() => []);
        await Promise.all(keys.map((k) => caches.delete(k).catch(() => false)));
        try {
          localStorage.setItem(SW_RESET_FLAG, '1');
        } catch {
          // ignore
        }
      }
    })
    .catch(() => {});
}

// Sync dynamic canonical URL for SEO without breaking Vite static HTML asset bundling
const canonicalEl = document.getElementById('canonical-url') as HTMLLinkElement | null;
if (canonicalEl) {
  canonicalEl.href = `${window.location.origin}${window.location.pathname}`;
}

createRoot(document.getElementById('root')!).render(<App />);
