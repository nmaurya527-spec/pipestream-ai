/**
 * Pure URL inspection rules for the YT Signal Blocker & Live Packet Guard.
 * Matches native Android PipePipe privacy:
 *  - ALLOW [✅ RAW MEDIA CDN - 0 VIEWS]: *.googlevideo.com/videoplayback (raw stateless bytes, never counts views)
 *  - ALLOW [✅ SAFE PROXY]: verified Piped/Invidious proxy CDNs
 *  - HARD-BLOCK [🛑 KILLED VIEW/TRACKING SIGNAL]: youtube.com, youtu.be, youtube-nocookie.com,
 *    /api/stats/watchtime, /api/stats/playback, /api/stats/qoe, /api/stats/atr,
 *    /ptracking, /log_event, googleads, doubleclick.net, and all iframe embeds.
 *
 * Zero browser globals so it is directly unit-testable with node:test.
 */

export type SignalCategory =
  | 'safe-local'
  | 'safe-proxy'
  | 'safe-raw-media'
  | 'blocked-host'
  | 'blocked-endpoint'
  | 'blocked-iframe';

export interface SignalCheckResult {
  blocked: boolean;
  reason: string;
  category: SignalCategory;
  hostname: string;
}

const BLOCKED_HOST_PATTERNS: ReadonlyArray<{ pattern: RegExp; reason: string }> = [
  { pattern: /(^|\.)youtube\.com$/i, reason: 'Killed view/tracking YouTube domain' },
  { pattern: /(^|\.)youtu\.be$/i, reason: 'Killed youtu.be shortlink' },
  { pattern: /(^|\.)youtube-nocookie\.com$/i, reason: 'Killed YouTube nocookie embed' },
  { pattern: /(^|\.)youtubei\.googleapis\.com$/i, reason: 'Killed YouTube InnerTube telemetry endpoint' },
  { pattern: /googleads/i, reason: 'Killed Google Ads tracker' },
  { pattern: /(^|\.)doubleclick\.net$/i, reason: 'Killed DoubleClick ad tracker' },
  { pattern: /(^|\.)googlesyndication\.com$/i, reason: 'Killed Google AdSense tracker' },
  { pattern: /(^|\.)googleadservices\.com$/i, reason: 'Killed Google Ad Services tracker' },
];

const WHITELISTED_PROXY_HOST_PATTERNS: ReadonlyArray<RegExp> = [
  /(^|\.)invidious\.nerdvpn\.de$/i,
  /(^|\.)invidious\.tiekoetter\.com$/i,
  /(^|\.)kavin\.rocks$/i,
  /(^|\.)private\.coffee$/i,
  /(^|\.)syncpundit\.io$/i,
  /(^|\.)mha\.fi$/i,
  /(^|\.)garudalinux\.org$/i,
];

const BLOCKED_PATH_PATTERNS: ReadonlyArray<{ pattern: RegExp; reason: string }> = [
  { pattern: /\/api\/stats\/watchtime/i, reason: 'Killed YouTube watchtime view ping' },
  { pattern: /\/api\/stats\/playback/i, reason: 'Killed YouTube playback telemetry ping' },
  { pattern: /\/api\/stats\/qoe/i, reason: 'Killed YouTube QoE telemetry ping' },
  { pattern: /\/api\/stats\/atr/i, reason: 'Killed YouTube ATR telemetry ping' },
  { pattern: /\/ptracking/i, reason: 'Killed YouTube ptracking signal' },
  { pattern: /\/log_event/i, reason: 'Killed YouTube event logging ping' },
];

const RAW_MEDIA_HOST_PATTERN = /(^|\.)googlevideo\.com$/i;
const RAW_MEDIA_PATH_PATTERN = /^(\/videoplayback|\/api\/manifest\/hls)/i;

export function isAllowedRawMediaCdnUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (!RAW_MEDIA_HOST_PATTERN.test(host)) return false;
    return RAW_MEDIA_PATH_PATTERN.test(parsed.pathname) || /\.m3u8(\?|$)/i.test(parsed.pathname + parsed.search);
  } catch {
    return false;
  }
}

export function evaluateOutgoingUrl(
  rawUrl: string,
  baseOrigin = 'http://localhost:3000'
): SignalCheckResult {
  const input = String(rawUrl || '').trim();
  if (!input) {
    return { blocked: false, reason: 'Empty URL', category: 'safe-local', hostname: '' };
  }
  if (input.startsWith('blob:') || input.startsWith('data:')) {
    return { blocked: false, reason: 'Local blob/data URL', category: 'safe-local', hostname: '' };
  }

  let parsed: URL;
  try {
    parsed = new URL(input, baseOrigin);
  } catch {
    return { blocked: false, reason: 'Relative/unparseable path', category: 'safe-local', hostname: '' };
  }

  // Always allow same-origin app & proxy API routes (/api/stream, /api/image-proxy, /api/proxy)
  try {
    const base = new URL(baseOrigin);
    if (parsed.origin === base.origin) {
      return {
        blocked: false,
        reason: 'Same-origin safe proxy route',
        category: 'safe-local',
        hostname: parsed.hostname,
      };
    }
  } catch {
    // continue checking
  }

  const host = parsed.hostname.toLowerCase();
  const pathWithQuery = `${parsed.pathname}${parsed.search}`;

  // 1. HARD-BLOCK telemetry/view/ad paths on ANY host first
  for (const rule of BLOCKED_PATH_PATTERNS) {
    if (rule.pattern.test(pathWithQuery)) {
      return {
        blocked: true,
        reason: rule.reason,
        category: 'blocked-endpoint',
        hostname: host,
      };
    }
  }

  // 2. HARD-BLOCK YouTube & ad tracking hosts
  for (const rule of BLOCKED_HOST_PATTERNS) {
    if (rule.pattern.test(host)) {
      return {
        blocked: true,
        reason: rule.reason,
        category: 'blocked-host',
        hostname: host,
      };
    }
  }

  // 3. ALLOW stateless raw media byte CDN (*.googlevideo.com/videoplayback & HLS manifests) — 0 views counted
  if (RAW_MEDIA_HOST_PATTERN.test(host)) {
    if (isAllowedRawMediaCdnUrl(parsed.toString())) {
      return {
        blocked: false,
        reason: 'Raw media byte CDN (0 views counted)',
        category: 'safe-raw-media',
        hostname: host,
      };
    }
    return {
      blocked: true,
      reason: 'Killed non-media googlevideo endpoint',
      category: 'blocked-host',
      hostname: host,
    };
  }

  // 4. ALLOW verified Piped/Invidious proxy CDNs
  for (const allowPattern of WHITELISTED_PROXY_HOST_PATTERNS) {
    if (allowPattern.test(host)) {
      return {
        blocked: false,
        reason: 'Whitelisted direct proxy CDN',
        category: 'safe-proxy',
        hostname: host,
      };
    }
  }

  return {
    blocked: false,
    reason: 'Verified external proxy/metadata origin',
    category: 'safe-proxy',
    hostname: host,
  };
}
