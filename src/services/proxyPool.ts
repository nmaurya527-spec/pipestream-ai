import { isSafeProxyUrl } from '../utils/proxyValidation.ts';

export interface DiscoveredInstance {
  url: string;
  type: 'piped' | 'invidious';
  label: string;
  region?: string;
  uptime?: number;
  api?: boolean | null;
  cors?: boolean | null;
  source: 'seed' | 'discovered';
}

// Healthy Piped/Invidious fallback pool (dead mirrors removed)
const SEED_INSTANCES: DiscoveredInstance[] = [
  {
    url: 'https://invidious.nerdvpn.de',
    type: 'invidious',
    label: 'Invidious NerdVPN',
    region: 'EU',
    uptime: 100,
    api: false,
    cors: false,
    source: 'seed',
  },
  {
    url: 'https://invidious.tiekoetter.com',
    type: 'invidious',
    label: 'Invidious Tiekoetter',
    region: 'EU',
    uptime: 100,
    api: null,
    cors: null,
    source: 'seed',
  },
  {
    url: 'https://api.piped.private.coffee',
    type: 'piped',
    label: 'Piped PrivateCoffee',
    region: 'EU',
    cors: true,
    source: 'seed',
  },
  {
    url: 'https://pipedapi.kavin.rocks',
    type: 'piped',
    label: 'Piped Kavin',
    region: 'Global',
    source: 'seed',
  },
  {
    url: 'https://yewtu.be',
    type: 'invidious',
    label: 'Invidious Yewtu.be',
    source: 'seed',
  },
  {
    url: 'https://invidious.private.coffee',
    type: 'invidious',
    label: 'Invidious PrivateCoffee',
    source: 'seed',
  },
];

const PREFERRED_ORDER_URLS = [
  'https://invidious.nerdvpn.de',
  'https://invidious.tiekoetter.com',
  'https://api.piped.private.coffee',
  'https://pipedapi.kavin.rocks',
];

const DEPRIORITIZED_HOSTS = new Set<string>();

function instanceScore(inst: DiscoveredInstance): number {
  let score = 0;
  try {
    const host = new URL(inst.url).hostname.toLowerCase();
    if (DEPRIORITIZED_HOSTS.has(host)) score -= 200;
  } catch {
    return -999;
  }
  if (inst.api === true && inst.cors === true) score += 120;
  else if (inst.api === true) score += 60;
  else if (inst.cors === true) score += 30;

  const prefIdx = PREFERRED_ORDER_URLS.indexOf(inst.url);
  if (prefIdx !== -1) {
    score += 50 - prefIdx * 8;
  }
  if (typeof inst.uptime === 'number' && Number.isFinite(inst.uptime)) {
    score += inst.uptime * 0.1;
  }
  return score;
}

const POOL_TTL_MS = 10 * 60_000;
let cachedPool: { expiresAt: number; instances: DiscoveredInstance[] } | null = null;
let inflightRefresh: Promise<DiscoveredInstance[]> | null = null;

function sanitizeInstanceUrl(raw: string): string | null {
  const cleaned = raw.trim().replace(/\/+$/, '');
  if (!cleaned.startsWith('https://')) return null;
  try {
    const h = new URL(cleaned).hostname.toLowerCase();
    if (h.endsWith('.ygg') || h.endsWith('.onion') || h.endsWith('.i2p') || h.includes('-ygg.')) {
      return null;
    }
  } catch {
    return null;
  }
  const check = isSafeProxyUrl(cleaned);
  if (!check.safe) return null;
  return cleaned;
}

async function discoverPipedInstances(): Promise<DiscoveredInstance[]> {
  const found: DiscoveredInstance[] = [];
  const push = (url: string, label: string, region?: string) => {
    const clean = sanitizeInstanceUrl(url);
    if (!clean) return;
    if (!found.some((i) => i.url === clean)) {
      found.push({ url: clean, type: 'piped', label, region, source: 'discovered' });
    }
  };

  try {
    const res = await fetch('https://piped-instances.kavin.rocks', {
      headers: { 'User-Agent': 'PipeStreamAI/1.0', Accept: 'application/json' },
      signal: AbortSignal.timeout(4500),
    });
    if (res.ok) {
      const list = (await res.json()) as Array<{ api_url?: string; name?: string; locations?: string }>;
      if (Array.isArray(list)) {
        for (const item of list.slice(0, 15)) {
          if (item?.api_url) {
            push(item.api_url, item.name || new URL(item.api_url).hostname, item.locations);
          }
        }
      }
    }
  } catch {
    // Fallback to GitHub docs mirror below
  }

  try {
    const res = await fetch(
      'https://raw.githubusercontent.com/TeamPiped/documentation/main/content/docs/public-instances/index.md',
      {
        headers: { 'User-Agent': 'PipeStreamAI/1.0' },
        signal: AbortSignal.timeout(4500),
      }
    );
    if (res.ok) {
      const md = await res.text();
      const urls = [...md.matchAll(/https:\/\/[a-z0-9.-]+/gi)].map((m) => m[0]);
      for (const u of urls) {
        if (u.includes('github') || u.includes('kavin.rocks/instances')) continue;
        try {
          const host = new URL(u).hostname;
          if (!host.includes('piped')) continue;
          push(u, `Piped ${host.replace(/^pipedapi\./, '').replace(/^api\.piped\./, '')}`);
        } catch {
          // ignore malformed URL
        }
      }
    }
  } catch {
    // Seed instances cover failure
  }

  return found;
}

async function discoverInvidiousInstances(): Promise<DiscoveredInstance[]> {
  const found: DiscoveredInstance[] = [];
  try {
    const res = await fetch('https://api.invidious.io/instances.json?sort_by=health', {
      headers: { 'User-Agent': 'PipeStreamAI/1.0', Accept: 'application/json' },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return found;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const list = (await res.json()) as Array<[string, any]>;
    if (!Array.isArray(list)) return found;

    for (const [host, meta] of list) {
      if (!host || meta?.type !== 'https') continue;
      if (meta?.monitor?.down) continue;
      const clean = sanitizeInstanceUrl(`https://${host}`);
      if (!clean) continue;
      const uptime = typeof meta?.monitor?.uptime === 'number' ? meta.monitor.uptime : undefined;
      found.push({
        url: clean,
        type: 'invidious',
        label: `Invidious ${host}`,
        region: typeof meta?.region === 'string' ? meta.region : undefined,
        uptime,
        api: typeof meta?.api === 'boolean' ? meta.api : null,
        cors: typeof meta?.cors === 'boolean' ? meta.cors : null,
        source: 'discovered',
      });
    }
  } catch {
    // Seed instances cover failure
  }
  return found;
}

async function refreshPool(): Promise<DiscoveredInstance[]> {
  const [piped, invidious] = await Promise.all([
    discoverPipedInstances(),
    discoverInvidiousInstances(),
  ]);

  const byUrl = new Map<string, DiscoveredInstance>();
  const merge = (inst: DiscoveredInstance) => {
    const clean = sanitizeInstanceUrl(inst.url);
    if (!clean) return;
    const prev = byUrl.get(clean);
    if (!prev) {
      byUrl.set(clean, { ...inst, url: clean });
    } else {
      byUrl.set(clean, {
        ...prev,
        ...inst,
        url: clean,
        api: inst.api ?? prev.api,
        cors: inst.cors ?? prev.cors,
        uptime: inst.uptime ?? prev.uptime,
      });
    }
  };

  for (const s of SEED_INSTANCES) merge(s);
  for (const i of invidious) merge(i);
  for (const p of piped) merge(p);

  const merged = Array.from(byUrl.values()).sort((a, b) => instanceScore(b) - instanceScore(a));

  cachedPool = {
    expiresAt: Date.now() + POOL_TTL_MS,
    instances: merged,
  };
  return merged;
}

export async function getHealthyProxyPool(forceRefresh = false): Promise<DiscoveredInstance[]> {
  if (!forceRefresh && cachedPool && cachedPool.expiresAt > Date.now()) {
    return cachedPool.instances;
  }
  if (!inflightRefresh) {
    inflightRefresh = refreshPool().finally(() => {
      inflightRefresh = null;
    });
  }
  return inflightRefresh;
}

export interface ProxiedStreamCandidate {
  url: string;
  type: 'invidious-api' | 'invidious-local' | 'piped-api';
  label: string;
  instanceUrl: string;
  mimeType: string;
  quality: string;
  cors?: boolean | null;
  api?: boolean | null;
}

/**
 * Generates strictly proxied CDN playback candidates (NEVER raw youtube.com or googlevideo.com URLs).
 * Prioritizes verified API+CORS instances (starting with yt.chocolatemoo53.com).
 */
export async function buildProxiedCdnCandidates(
  videoId: string,
  audioOnly: boolean,
  quality: string
): Promise<ProxiedStreamCandidate[]> {
  const pool = await getHealthyProxyPool();
  const safeId = encodeURIComponent(videoId);
  const candidates: ProxiedStreamCandidate[] = [];
  const itag = audioOnly ? '140' : quality === '720p' || quality === '1080p' ? '22' : '18';

  for (const inst of pool) {
    if (inst.type === 'invidious') {
      // For verified API+CORS instances like yt.chocolatemoo53.com, expose /api/v1/videos/:id first
      if (inst.api === true) {
        candidates.push({
          url: `${inst.url}/api/v1/videos/${safeId}`,
          type: 'invidious-api',
          label: `${inst.label} API`,
          instanceUrl: inst.url,
          mimeType: audioOnly ? 'audio/mp4' : 'video/mp4',
          quality: audioOnly ? 'Audio' : quality,
          cors: inst.cors,
          api: inst.api,
        });
      }
      // Primary local=true proxy route so media bytes ALWAYS route through the Invidious CDN proxy
      candidates.push({
        url: `${inst.url}/latest_version?id=${safeId}&itag=${itag}&local=true`,
        type: 'invidious-local',
        label: `${inst.label} (local=true)`,
        instanceUrl: inst.url,
        mimeType: audioOnly ? 'audio/mp4' : 'video/mp4',
        quality: audioOnly ? 'Audio M4A' : itag === '22' ? '720p' : '360p',
        cors: inst.cors,
        api: inst.api,
      });
      if (!audioOnly && itag !== '18') {
        candidates.push({
          url: `${inst.url}/latest_version?id=${safeId}&itag=18&local=true`,
          type: 'invidious-local',
          label: `${inst.label} 360p (local=true)`,
          instanceUrl: inst.url,
          mimeType: 'video/mp4',
          quality: '360p',
          cors: inst.cors,
          api: inst.api,
        });
      }
    } else {
      candidates.push({
        url: `${inst.url}/streams/${safeId}`,
        type: 'piped-api',
        label: inst.label,
        instanceUrl: inst.url,
        mimeType: audioOnly ? 'audio/mp4' : 'video/mp4',
        quality: audioOnly ? 'Audio' : quality,
        cors: inst.cors,
        api: inst.api,
      });
    }
  }

  return candidates;
}
