// PipeStream AI — Service Worker YT Signal Blocker (PipePipe Privacy Model)
// Allows stateless *.googlevideo.com/videoplayback byte CDN (0 views) & verified Piped/Invidious proxy CDNs.
// Hard-blocks ALL youtube.com, view/tracking telemetry pings, and ad trackers.

const SW_GUARD_VERSION = 'pipestream-sw-guard-v3-2026-12-26';

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      try {
        const keys = await caches.keys();
        await Promise.all(
          keys
            .filter((k) => k.includes('sw-guard') || k.includes('workbox') || k.includes('pipestream'))
            .map((k) => caches.delete(k))
        );
      } catch {
        // ignore cache cleanup errors
      }
      await self.clients.claim();
    })()
  );
});

const SW_BLOCKED_HOSTS = [
  /(^|\.)youtube\.com$/i,
  /(^|\.)youtu\.be$/i,
  /(^|\.)youtube-nocookie\.com$/i,
  /(^|\.)youtubei\.googleapis\.com$/i,
  /googleads/i,
  /(^|\.)doubleclick\.net$/i,
  /(^|\.)googlesyndication\.com$/i,
  /(^|\.)googleadservices\.com$/i,
];

const SW_BLOCKED_PATHS = [
  /\/api\/stats\/watchtime/i,
  /\/api\/stats\/playback/i,
  /\/api\/stats\/qoe/i,
  /\/api\/stats\/atr/i,
  /\/ptracking/i,
  /\/log_event/i,
];

const SW_RAW_MEDIA_HOST = /(^|\.)googlevideo\.com$/i;
const SW_RAW_MEDIA_PATH = /^(\/videoplayback|\/api\/manifest\/hls)/i;

const SW_ALLOWED_PROXY_HOSTS = [
  /(^|\.)invidious\.nerdvpn\.de$/i,
  /(^|\.)invidious\.tiekoetter\.com$/i,
  /(^|\.)kavin\.rocks$/i,
  /(^|\.)private\.coffee$/i,
  /(^|\.)syncpundit\.io$/i,
  /(^|\.)mha\.fi$/i,
  /(^|\.)garudalinux\.org$/i,
];

function checkSwBlocked(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.origin === self.location.origin) return null;
    const h = parsed.hostname.toLowerCase();
    const pq = parsed.pathname + parsed.search;

    // 1. Always hard-block telemetry paths on ANY host
    for (const rx of SW_BLOCKED_PATHS) {
      if (rx.test(pq)) return `SW killed telemetry path: ${parsed.pathname}`;
    }
    // 2. Always hard-block YouTube & ad hosts
    for (const rx of SW_BLOCKED_HOSTS) {
      if (rx.test(h)) return `SW killed host: ${h}`;
    }
    // 3. Allow stateless raw media bytes (*.googlevideo.com/videoplayback & HLS manifests)
    if (SW_RAW_MEDIA_HOST.test(h)) {
      if (SW_RAW_MEDIA_PATH.test(parsed.pathname) || /\.m3u8(\?|$)/i.test(pq)) {
        return null;
      }
      return `SW killed non-media googlevideo path: ${parsed.pathname}`;
    }
    // 4. Allow verified Piped/Invidious proxy CDNs
    for (const allowRx of SW_ALLOWED_PROXY_HOSTS) {
      if (allowRx.test(h)) return null;
    }
    return null;
  } catch {
    return null;
  }
}

self.addEventListener('fetch', (event) => {
  // NEVER intercept <video>/<audio> Range requests or /api/stream/ media pipes
  if (
    event.request.headers.has('range') ||
    event.request.destination === 'video' ||
    event.request.destination === 'audio' ||
    event.request.url.includes('/api/stream/')
  ) {
    return;
  }

  const reason = checkSwBlocked(event.request.url);
  if (!reason) {
    return;
  }

  event.respondWith(
    new Response('', {
      status: 403,
      statusText: 'Blocked by PipeStream YT Signal Guard',
      headers: { 'X-PipeStream-Guard': 'blocked-0-bytes' },
    })
  );

  self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
    for (const client of clients) {
      client.postMessage({
        type: 'GUARD_BLOCKED',
        url: event.request.url,
        reason,
      });
    }
  }).catch(() => {});
});
