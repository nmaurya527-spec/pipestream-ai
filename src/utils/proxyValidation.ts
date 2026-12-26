/**
 * Pure SSRF & URL validation helpers for the /api/proxy route.
 * Zero DOM or asset dependencies so server.ts and node:test can share it directly.
 */

const BLOCKED_EXACT_HOSTS = new Set([
  'localhost',
  'localhost.localdomain',
  'metadata.google.internal',
  'metadata.goog',
  '0.0.0.0',
  '::1',
  '[::1]',
]);

const BLOCKED_SUFFIXES = [
  '.local',
  '.localhost',
  '.internal',
  '.home.arpa',
];

export function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split('.');
  if (parts.length !== 4) return false;
  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;

  const [a, b] = nums;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a >= 224) return true; // multicast / reserved
  return false;
}

export function isPrivateHost(rawHostname: string): boolean {
  const host = rawHostname.toLowerCase().trim().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (BLOCKED_EXACT_HOSTS.has(host)) return true;
  if (BLOCKED_SUFFIXES.some((s) => host.endsWith(s))) return true;

  // Check IPv4
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) {
    return isPrivateIpv4(host);
  }

  // Check IPv6 loopback, link-local, unique local, IPv4-mapped
  if (host.includes(':')) {
    if (host === '::' || host === '::1') return true;
    if (host.startsWith('fc') || host.startsWith('fd')) return true; // fc00::/7
    if (host.startsWith('fe80:') || host.startsWith('fe8') || host.startsWith('fe9') || host.startsWith('fea') || host.startsWith('feb')) return true;
    if (host.startsWith('::ffff:')) {
      const mapped = host.slice('::ffff:'.length);
      if (isPrivateIpv4(mapped)) return true;
    }
  }

  // Decimal/hex/octal obfuscated IP checks (e.g., 2130706433 or 0x7f000001)
  if (/^(0x[0-9a-f]+|\d+)$/i.test(host)) {
    return true;
  }

  return false;
}

export interface ProxyUrlValidationResult {
  safe: boolean;
  reason?: string;
  parsed?: URL;
}

export function isSafeProxyUrl(urlString: string): ProxyUrlValidationResult {
  if (!urlString || typeof urlString !== 'string') {
    return { safe: false, reason: 'Missing target URL' };
  }
  const trimmed = urlString.trim();
  if (trimmed.length > 2048) {
    return { safe: false, reason: 'URL exceeds maximum length' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { safe: false, reason: 'Malformed URL' };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { safe: false, reason: `Blocked protocol: ${parsed.protocol}` };
  }

  // Block embedded credentials
  if (parsed.username || parsed.password) {
    return { safe: false, reason: 'URL credentials are not allowed' };
  }

  // Block YouTube domains to guarantee zero tracking/embed calls to youtube.com
  const host = parsed.hostname.toLowerCase();
  if (
    host === 'youtube.com' ||
    host.endsWith('.youtube.com') ||
    host === 'youtu.be' ||
    host === 'youtube-nocookie.com' ||
    host.endsWith('.youtube-nocookie.com')
  ) {
    return { safe: false, reason: 'Direct youtube.com requests are blocked by PipeStream policy' };
  }

  if (isPrivateHost(host)) {
    return { safe: false, reason: 'Private or loopback host is blocked' };
  }

  return { safe: true, parsed };
}

export function isSafeDisplayUrl(urlString: string | undefined): boolean {
  if (!urlString) return false;
  if (urlString.startsWith('/')) return !urlString.startsWith('//');
  try {
    const parsed = new URL(urlString);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function normalizeInstanceUrl(raw: string): string | null {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return null;
  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  const check = isSafeProxyUrl(candidate);
  if (!check.safe || !check.parsed) return null;
  return check.parsed.origin + (check.parsed.pathname === '/' ? '' : check.parsed.pathname.replace(/\/+$/, ''));
}
