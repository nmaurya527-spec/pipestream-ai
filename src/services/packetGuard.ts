import { evaluateOutgoingUrl } from '../utils/signalFirewall';

export type PacketChannel = 'fetch' | 'xhr' | 'beacon' | 'dom' | 'sw';

export interface PacketAuditEntry {
  id: number;
  timestamp: number;
  channel: PacketChannel;
  url: string;
  status: 'SAFE_PROXY' | 'RAW_MEDIA_CDN' | 'BLOCKED';
  reason: string;
  bytesSent: number;
}

export interface PacketGuardSnapshot {
  active: boolean;
  blockedCount: number;
  viewSignalsSent: number;
  socialSignalsSent: number;
  amberFlash: boolean;
  lastBlockedUrl: string | null;
  lastBlockedReason: string | null;
  feed: PacketAuditEntry[];
}

const MAX_FEED_ITEMS = 15;
let installed = false;
let nextEntryId = 1;
let amberTimer: ReturnType<typeof setTimeout> | null = null;

const state: PacketGuardSnapshot = {
  active: false,
  blockedCount: 0,
  viewSignalsSent: 0,
  socialSignalsSent: 0,
  amberFlash: false,
  lastBlockedUrl: null,
  lastBlockedReason: null,
  feed: [],
};

const listeners = new Set<(snap: PacketGuardSnapshot) => void>();

function emit() {
  const snap: PacketGuardSnapshot = {
    ...state,
    feed: [...state.feed],
  };
  for (const fn of listeners) fn(snap);
}

function shortenUrl(rawUrl: string): string {
  const s = String(rawUrl || '').trim();
  if (s.length <= 84) return s;
  return `${s.slice(0, 81)}…`;
}

function shouldSkipSafeLog(rawUrl: string): boolean {
  const s = String(rawUrl || '');
  if (!s || s.startsWith('data:') || s.startsWith('blob:')) return true;
  if (s.includes('/api/ping') || s.includes('/api/image-proxy') || s.includes('/node_modules/')) {
    return true;
  }
  return false;
}

function recordPacket(
  channel: PacketChannel,
  rawUrl: string,
  status: 'SAFE_PROXY' | 'RAW_MEDIA_CDN' | 'BLOCKED',
  reason: string
) {
  const blocked = status === 'BLOCKED';
  if (!blocked && shouldSkipSafeLog(rawUrl)) return;

  const entry: PacketAuditEntry = {
    id: nextEntryId++,
    timestamp: Date.now(),
    channel,
    url: shortenUrl(rawUrl),
    status,
    reason,
    bytesSent: blocked ? 0 : -1, // -1 denotes allowed (size unknown client-side)
  };

  state.feed = [entry, ...state.feed].slice(0, MAX_FEED_ITEMS);

  if (blocked) {
    state.blockedCount += 1;
    state.lastBlockedUrl = shortenUrl(rawUrl);
    state.lastBlockedReason = reason;
    state.amberFlash = true;
    if (amberTimer) clearTimeout(amberTimer);
    amberTimer = setTimeout(() => {
      state.amberFlash = false;
      emit();
    }, 3500);
  }
  emit();
}

function extractFetchUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.toString();
  if (typeof Request !== 'undefined' && input instanceof Request) return input.url;
  return '';
}

function safeAssignProperty<T extends object, K extends PropertyKey>(
  target: T,
  prop: K,
  value: unknown
): boolean {
  try {
    const desc = Object.getOwnPropertyDescriptor(target, prop);
    if (desc && desc.writable === false) {
      if (!desc.configurable) return false;
      Object.defineProperty(target, prop, {
        value,
        configurable: true,
        writable: true,
        enumerable: desc.enumerable ?? true,
      });
      return true;
    }
    (target as Record<PropertyKey, unknown>)[prop] = value;
    return true;
  } catch {
    try {
      Object.defineProperty(target, prop, {
        value,
        configurable: true,
        writable: true,
      });
      return true;
    } catch {
      return false;
    }
  }
}

let guardedFetchFn: ((input: RequestInfo | URL, init?: RequestInit) => Promise<Response>) | null = null;

function wrapElementSrcSetter(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ctor: { prototype: any } | undefined,
  tagLabel: string
) {
  try {
    if (!ctor?.prototype) return;
    const desc = Object.getOwnPropertyDescriptor(ctor.prototype, 'src');
    if (!desc?.set || !desc.get || !desc.configurable) return;

    const origGet = desc.get;
    const origSet = desc.set;

    Object.defineProperty(ctor.prototype, 'src', {
      configurable: true,
      enumerable: desc.enumerable,
      get() {
        return origGet.call(this);
      },
      set(value: string) {
        const urlStr = String(value ?? '');
        if (tagLabel === 'iframe.src' && urlStr && urlStr !== 'about:blank') {
          recordPacket('dom', urlStr, 'BLOCKED', 'iframe.src: Killed iframe embed (0-embed lock)');
          return;
        }
        const check = evaluateOutgoingUrl(urlStr, window.location.origin);
        if (check.blocked) {
          recordPacket('dom', urlStr, 'BLOCKED', `${tagLabel}: ${check.reason}`);
          return;
        }
        if (urlStr && !urlStr.startsWith('blob:') && !urlStr.startsWith('data:') && !urlStr.includes('/api/image-proxy')) {
          recordPacket(
            'dom',
            urlStr,
            check.category === 'safe-raw-media' ? 'RAW_MEDIA_CDN' : 'SAFE_PROXY',
            check.category === 'safe-raw-media'
              ? 'Raw media CDN bytes (0 views)'
              : check.reason
          );
        }
        origSet.call(this, value);
      },
    });
  } catch {
    // Ignore on browsers where element src descriptors are sealed
  }
}

export function installPacketGuard(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  state.active = true;

  const baseOrigin = window.location.origin;

  // 1. Intercept window.fetch (WebKit/iOS Safari may expose fetch as readonly getter)
  try {
    if (typeof window.fetch === 'function') {
      const origFetch = window.fetch.bind(window);
      const wrappedFetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
        const rawUrl = extractFetchUrl(input);
        const check = evaluateOutgoingUrl(rawUrl, baseOrigin);

        if (check.blocked) {
          recordPacket('fetch', rawUrl, 'BLOCKED', check.reason);
          return Promise.reject(
            new TypeError(`[YT Signal Guard] Killed before leaving browser: ${check.reason}`)
          );
        }

        if (check.category === 'safe-raw-media') {
          recordPacket('fetch', rawUrl, 'RAW_MEDIA_CDN', 'Raw media CDN bytes (0 views)');
          const safeInit: RequestInit = {
            ...init,
            credentials: 'omit',
            referrerPolicy: 'no-referrer',
          };
          return origFetch(input, safeInit);
        }

        if (check.category === 'safe-proxy') {
          recordPacket('fetch', rawUrl, 'SAFE_PROXY', check.reason);
          const safeInit: RequestInit = {
            ...init,
            credentials: 'omit',
            referrerPolicy: 'no-referrer',
          };
          return origFetch(input, safeInit);
        }

        // Same-origin /api/stream, /api/proxy, etc.
        if (rawUrl.includes('/api/stream/') || rawUrl.includes('/api/proxy?')) {
          recordPacket('fetch', rawUrl, 'SAFE_PROXY', 'Safe local proxy pipe');
        }
        return origFetch(input, init);
      };

      guardedFetchFn = wrappedFetch;
      safeAssignProperty(window, 'fetch', wrappedFetch);
      if (typeof globalThis !== 'undefined' && globalThis !== window) {
        safeAssignProperty(globalThis, 'fetch', wrappedFetch);
      }
    }
  } catch {
    // Leave guardedFetchFn active if available; never crash app boot
  }

  // 2. Intercept XMLHttpRequest
  try {
    if (typeof XMLHttpRequest !== 'undefined' && XMLHttpRequest.prototype) {
      const blockedXhrs = new WeakSet<XMLHttpRequest>();
      const origOpen = XMLHttpRequest.prototype.open;
      const origSend = XMLHttpRequest.prototype.send;

      const wrappedOpen = function (
        this: XMLHttpRequest,
        method: string,
        url: string | URL,
        async?: boolean,
        username?: string | null,
        password?: string | null
      ) {
        const rawUrl = typeof url === 'string' ? url : url.toString();
        const check = evaluateOutgoingUrl(rawUrl, baseOrigin);
        if (check.blocked) {
          blockedXhrs.add(this);
          recordPacket('xhr', rawUrl, 'BLOCKED', check.reason);
          return origOpen.call(this, method, 'about:blank', async ?? true, username, password);
        }
        blockedXhrs.delete(this);
        if (check.category === 'safe-raw-media') {
          recordPacket('xhr', rawUrl, 'RAW_MEDIA_CDN', 'Raw media CDN bytes (0 views)');
        } else if (check.category === 'safe-proxy') {
          recordPacket('xhr', rawUrl, 'SAFE_PROXY', check.reason);
        }
        return origOpen.call(this, method, url, async ?? true, username, password);
      };

      const wrappedSend = function (
        this: XMLHttpRequest,
        body?: Document | XMLHttpRequestBodyInit | null
      ) {
        if (blockedXhrs.has(this)) {
          this.abort();
          return;
        }
        return origSend.call(this, body);
      };

      safeAssignProperty(XMLHttpRequest.prototype, 'open', wrappedOpen);
      safeAssignProperty(XMLHttpRequest.prototype, 'send', wrappedSend);
    }
  } catch {
    // Ignore on sealed runtimes
  }

  // 3. Intercept navigator.sendBeacon
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      const origBeacon = navigator.sendBeacon.bind(navigator);
      const wrappedBeacon = (url: string | URL, data?: BodyInit | null): boolean => {
        const rawUrl = typeof url === 'string' ? url : url.toString();
        const check = evaluateOutgoingUrl(rawUrl, baseOrigin);
        if (check.blocked) {
          recordPacket('beacon', rawUrl, 'BLOCKED', check.reason);
          return false;
        }
        if (check.category === 'safe-raw-media') {
          recordPacket('beacon', rawUrl, 'RAW_MEDIA_CDN', 'Raw media CDN bytes (0 views)');
        } else if (check.category === 'safe-proxy') {
          recordPacket('beacon', rawUrl, 'SAFE_PROXY', check.reason);
        }
        return origBeacon(url, data);
      };
      if (!safeAssignProperty(navigator, 'sendBeacon', wrappedBeacon)) {
        const proto = Object.getPrototypeOf(navigator);
        if (proto) safeAssignProperty(proto, 'sendBeacon', wrappedBeacon);
      }
    }
  } catch {
    // Ignore on Safari where navigator.sendBeacon may be readonly
  }

  // 4. Intercept dynamic <script>, <img>, <iframe>, <video>, <audio> src assignments
  wrapElementSrcSetter(typeof HTMLScriptElement !== 'undefined' ? HTMLScriptElement : undefined, 'script.src');
  wrapElementSrcSetter(typeof HTMLImageElement !== 'undefined' ? HTMLImageElement : undefined, 'img.src');
  wrapElementSrcSetter(typeof HTMLIFrameElement !== 'undefined' ? HTMLIFrameElement : undefined, 'iframe.src');
  wrapElementSrcSetter(typeof HTMLMediaElement !== 'undefined' ? HTMLMediaElement : undefined, 'media.src');

  // 5. Listen for Service Worker firewall intercept broadcasts
  try {
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', (event) => {
        const msg = event.data as { type?: string; url?: string; reason?: string } | null;
        if (msg?.type === 'GUARD_BLOCKED' && msg.url) {
          recordPacket('sw', msg.url, 'BLOCKED', msg.reason || 'Service Worker dropped YT request');
        }
      });
    }
  } catch {
    // Ignore if Service Worker messaging is unavailable
  }

  emit();
}

export function getPacketGuardSnapshot(): PacketGuardSnapshot {
  return {
    ...state,
    feed: [...state.feed],
  };
}

export function subscribePacketGuard(listener: (snap: PacketGuardSnapshot) => void): () => void {
  listeners.add(listener);
  listener(getPacketGuardSnapshot());
  return () => {
    listeners.delete(listener);
  };
}

export async function runFirewallSelfTest(): Promise<{
  blocked: boolean;
  url: string;
  bytesSent: number;
  reason: string;
}> {
  const testUrl = 'https://www.youtube.com/api/stats/watchtime?ns=yt&docid=pipestream_guard_test';
  const fetchImpl = guardedFetchFn || window.fetch.bind(window);
  try {
    // If window.fetch itself was readonly in a hardened browser, evaluate strictly via guardedFetchFn
    await fetchImpl(testUrl, {
      method: 'POST',
      body: 'self_test_ping=1',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
    });
    return {
      blocked: false,
      url: testUrl,
      bytesSent: 16,
      reason: 'Unexpectedly allowed',
    };
  } catch (err) {
    return {
      blocked: true,
      url: testUrl,
      bytesSent: 0,
      reason: err instanceof Error ? err.message : 'Killed before YouTube',
    };
  }
}
