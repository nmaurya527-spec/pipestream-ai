import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import path from 'path';
import fs from 'fs';
import os from 'os';
import { Readable } from 'stream';
import { performance } from 'perf_hooks';
import { GoogleGenAI } from '@google/genai';
import { isSafeProxyUrl } from './src/utils/proxyValidation.ts';
import {
  abortOtherYtDlpProcesses,
  FALLBACK_PUBLIC_INSTANCES,
  fetchChannelVideosInnertube,
  fetchTrendingInnertube,
  fetchVideoDetailsInnertube,
  getPrimaryInnertube,
  getSearchSuggestionsInnertube,
  invalidateStreamCache,
  resolveDirectStreamWithReport,
  searchInnertubeWithChannels,
} from './src/services/innertubeEngine.ts';
import { buildProxiedCdnCandidates, getHealthyProxyPool } from './src/services/proxyPool.ts';
import { isPoTokenCached } from './src/services/poTokenService.ts';

const PORT = Number(process.env.PORT) || 3000;
const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));

// Warm up Innertube engine asynchronously on boot (non-blocking)
void getPrimaryInnertube().catch(() => {});

// Pre-allocated 64KB zero-overhead buffer for real chunk download speed tests (zero Math.random!)
const SPEED_TEST_CHUNK = Buffer.alloc(65536, 0x50);

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function isAiConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY');
}

// Health check
app.get('/api/health', (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    ok: true,
    engine: 'Built-in Multi-Engine (Innertube + ytdl-core)',
    aiConfigured: isAiConfigured(),
  });
});

// Helper to resolve public canonical origin for SEO files
function resolvePublicBaseUrl(req: Request): string {
  const configured = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
  if (configured && /^https?:\/\//.test(configured) && !configured.includes('MY_APP_URL')) {
    return configured;
  }
  const proto = (req.headers['x-forwarded-proto'] as string)?.split(',')[0]?.trim() || req.protocol || 'https';
  const host = (req.headers['x-forwarded-host'] as string)?.split(',')[0]?.trim() || req.get('host') || `localhost:${PORT}`;
  return `${proto}://${host}`;
}

// High-CTR 1200x630 OpenGraph & Twitter preview banner
app.get('/og-banner.png', (_req: Request, res: Response) => {
  const candidates = [
    path.resolve(process.cwd(), 'public', 'og-banner.png'),
    path.resolve(process.cwd(), 'dist', 'og-banner.png'),
  ];
  const filePath = candidates.find((p) => fs.existsSync(p));
  if (!filePath) {
    res.status(404).end();
    return;
  }
  res.setHeader('Content-Type', 'image/png');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.sendFile(filePath);
});

// SEO robots.txt for Google Search Console
app.get('/robots.txt', (req: Request, res: Response) => {
  const baseUrl = resolvePublicBaseUrl(req);
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.send(
    `User-agent: *\nAllow: /\nDisallow: /api/\n\nSitemap: ${baseUrl}/sitemap.xml\n`
  );
});

// SEO sitemap.xml for Google Search Console
app.get('/sitemap.xml', (req: Request, res: Response) => {
  const baseUrl = resolvePublicBaseUrl(req);
  const lastmod = new Date().toISOString().split('T')[0];
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.send(`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc>${baseUrl}/</loc>
    <lastmod>${lastmod}</lastmod>
    <changefreq>daily</changefreq>
    <priority>1.0</priority>
  </url>
</urlset>
`);
});

// 100% REAL ACCURATE PING (uses performance.now(), zero Math.random(), Cache-Control: no-store)
app.get('/api/ping', async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');

  const start = performance.now();
  const checkRoutes = req.query.routes === '1';

  let engineOk = false;
  let upstreamLatencyMs = 0;
  try {
    const tUp = performance.now();
    await getPrimaryInnertube();
    upstreamLatencyMs = Math.max(0, Math.round((performance.now() - tUp) * 10) / 10);
    engineOk = true;
  } catch {
    engineOk = false;
  }

  // Optional real upstream HEAD check against active engine URL if provided
  const activeUrl = typeof req.query.engine === 'string' ? req.query.engine.trim() : '';
  if (activeUrl && activeUrl.startsWith('http')) {
    const safe = isSafeProxyUrl(activeUrl);
    if (safe.safe) {
      const tExt = performance.now();
      try {
        await fetch(activeUrl, { method: 'HEAD', signal: AbortSignal.timeout(2500) });
        upstreamLatencyMs = Math.max(1, Math.round(performance.now() - tExt));
      } catch {
        // leave upstreamLatencyMs as measured
      }
    }
  }

  const basePayload = {
    ok: true,
    engine: 'Built-in Multi-Engine (Innertube + ytdl-core)',
    engineType: 'builtin',
    engineReady: engineOk,
    serverLatencyMs: Math.max(0, Math.round((performance.now() - start) * 10) / 10),
    upstreamLatencyMs,
    aiConfigured: isAiConfigured(),
    timestamp: Date.now(),
  };

  if (!checkRoutes) {
    res.json(basePayload);
    return;
  }

  // Real parallel benchmark of fallback instances
  const routeChecks = await Promise.all(
    FALLBACK_PUBLIC_INSTANCES.map(async (inst) => {
      const t0 = performance.now();
      try {
        const probeUrl =
          inst.type === 'invidious'
            ? `${inst.url}/api/v1/stats`
            : `${inst.url}/trending?region=US`;
        const r = await fetch(probeUrl, {
          headers: { 'User-Agent': 'PipeStreamAI/1.0', Accept: 'application/json' },
          signal: AbortSignal.timeout(3500),
        });
        return {
          url: inst.url,
          label: inst.label,
          type: inst.type,
          ok: r.ok,
          latencyMs: Math.max(1, Math.round(performance.now() - t0)),
        };
      } catch {
        return {
          url: inst.url,
          label: inst.label,
          type: inst.type,
          ok: false,
          latencyMs: Math.max(1, Math.round(performance.now() - t0)),
        };
      }
    })
  );

  res.json({
    ...basePayload,
    routes: [
      {
        url: 'builtin://node-innertube',
        label: 'Built-in Multi-Engine (Innertube + ytdl-core)',
        type: 'builtin',
        ok: engineOk,
        latencyMs: basePayload.serverLatencyMs,
      },
      ...routeChecks,
    ],
  });
});

// Real 64KB chunk download speed test endpoint (Cache-Control: no-store)
app.get('/api/speedtest', (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Content-Length', String(SPEED_TEST_CHUNK.length));
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.status(200).end(SPEED_TEST_CHUNK);
});

app.post('/api/ping', async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim().replace(/\/+$/, '') : '';
  const type = req.body?.type === 'invidious' ? 'invidious' : req.body?.type === 'builtin' ? 'builtin' : 'piped';

  if (type === 'builtin' || rawUrl.startsWith('builtin://')) {
    const start = performance.now();
    try {
      await getPrimaryInnertube();
      res.json({
        ok: true,
        status: 200,
        latencyMs: Math.max(0, Math.round(performance.now() - start)),
        engine: 'Built-in Multi-Engine (Innertube + ytdl-core)',
      });
    } catch (err) {
      res.json({
        ok: false,
        latencyMs: Math.max(0, Math.round(performance.now() - start)),
        error: err instanceof Error ? err.message : 'Engine error',
      });
    }
    return;
  }

  const check = isSafeProxyUrl(rawUrl);
  if (!check.safe) {
    res.status(400).json({ ok: false, error: check.reason || 'Invalid instance URL' });
    return;
  }

  const probeUrl =
    type === 'invidious' ? `${rawUrl}/api/v1/stats` : `${rawUrl}/trending?region=US`;

  const start = performance.now();
  try {
    const upstream = await fetchWithSafeRedirects(
      probeUrl,
      { 'User-Agent': 'PipeStreamAI/1.0', Accept: 'application/json' },
      2
    );
    res.json({ ok: upstream.ok, status: upstream.status, latencyMs: Math.max(1, Math.round(performance.now() - start)) });
  } catch (err) {
    res.json({
      ok: false,
      latencyMs: Math.max(1, Math.round(performance.now() - start)),
      error: err instanceof Error ? err.message : 'Unreachable',
    });
  }
});

// Safe redirect fetch helper for proxy endpoints
const ALLOWED_FORWARD_REQ_HEADERS = ['range', 'accept', 'accept-language'];
const ALLOWED_FORWARD_RES_HEADERS = [
  'content-type',
  'content-length',
  'content-range',
  'accept-ranges',
  'cache-control',
  'etag',
  'last-modified',
];

async function fetchWithSafeRedirects(
  targetUrl: string,
  headers: Record<string, string>,
  maxRedirects = 4
) {
  let current = targetUrl;
  for (let i = 0; i <= maxRedirects; i++) {
    const check = isSafeProxyUrl(current);
    if (!check.safe) {
      throw new Error(check.reason || 'Unsafe target URL');
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      const upstream = await fetch(current, {
        method: 'GET',
        headers,
        redirect: 'manual',
        signal: controller.signal,
      });
      clearTimeout(timeout);

      if (upstream.status >= 300 && upstream.status < 400) {
        const location = upstream.headers.get('location');
        if (!location) return upstream;
        current = new URL(location, current).toString();
        continue;
      }
      return upstream;
    } catch (err) {
      clearTimeout(timeout);
      throw err;
    }
  }
  throw new Error('Too many redirects');
}

// Shared allowlisted image proxy (yt3.ggpht.com, i.ytimg.com, googleusercontent.com)
async function handleImageProxy(req: Request, res: Response) {
  const rawUrl = typeof req.query.url === 'string' ? req.query.url : '';
  if (!rawUrl) {
    res.status(400).end();
    return;
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    res.status(400).end();
    return;
  }
  const host = parsed.hostname.toLowerCase();
  const isAllowed =
    (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
    (host.endsWith('ytimg.com') ||
      host.endsWith('ggpht.com') ||
      host.endsWith('googleusercontent.com'));

  if (!isAllowed) {
    res.status(403).json({ error: 'Host not allowed for image proxy' });
    return;
  }

  try {
    const upstream = await fetch(parsed.toString(), {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
        Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
      },
      signal: AbortSignal.timeout(8000),
    });
    if (!upstream.ok || !upstream.body) {
      res.status(upstream.status || 502).end();
      return;
    }
    res.status(200);
    res.setHeader('Content-Type', upstream.headers.get('content-type') || 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    const stream = Readable.fromWeb(upstream.body as unknown as import('stream/web').ReadableStream);
    stream.on('error', () => res.end());
    stream.pipe(res);
  } catch {
    res.status(502).end();
  }
}

app.get('/api/image-proxy', handleImageProxy);
app.get('/api/thumb', handleImageProxy);

// PRIMARY: Real-time Trending / Curated Long-Form Feed
app.get('/api/trending', async (_req: Request, res: Response) => {
  try {
    const videos = await fetchTrendingInnertube(24);
    res.json({
      videos,
      engine: 'Built-in Multi-Engine (Innertube)',
      isLive: true,
    });
  } catch (err) {
    res.status(502).json({
      videos: [],
      isLive: false,
      error: err instanceof Error ? err.message : 'Trending fetch failed',
    });
  }
});

// Live search autocomplete suggestions
app.get('/api/search/suggestions', async (req: Request, res: Response) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  if (!q) {
    res.json({ suggestions: [] });
    return;
  }
  try {
    const suggestions = await getSearchSuggestionsInnertube(q);
    res.json({ suggestions });
  } catch {
    res.json({ suggestions: [] });
  }
});

// PRIMARY: Real-time Search with Creator Channel Cards + Filters + Shorts allowed in search
app.get('/api/search', async (req: Request, res: Response) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const allowShorts = req.query.allowShorts !== '0';
  const uploadDate = typeof req.query.uploadDate === 'string' ? req.query.uploadDate : undefined;
  const duration = typeof req.query.duration === 'string' ? req.query.duration : undefined;

  if (!q) {
    res.status(400).json({ error: 'Search query (q) is required.' });
    return;
  }

  try {
    const { videos, channels } = await searchInnertubeWithChannels(q, allowShorts, 24, {
      uploadDate,
      duration,
    });
    res.json({
      videos,
      channels,
      query: q,
      engine: 'Built-in Multi-Engine (Innertube)',
      isLive: true,
    });
  } catch (err) {
    res.status(502).json({
      videos: [],
      channels: [],
      isLive: false,
      error: err instanceof Error ? err.message : 'Search failed',
    });
  }
});

// PRIMARY: Real-time Channel Uploads Feed (for pure local Subscriptions hub!)
app.get('/api/channel/:channelId', async (req: Request, res: Response) => {
  const channelId = String(req.params.channelId || '').trim();
  if (!channelId || channelId.length > 100) {
    res.status(400).json({ error: 'Invalid channel ID' });
    return;
  }
  try {
    const data = await fetchChannelVideosInnertube(channelId, 16);
    res.json({
      videos: data.videos,
      channelAvatar: data.channelAvatar,
      channelName: data.channelName,
      engine: 'Built-in Multi-Engine (Innertube)',
      isLive: true,
    });
  } catch (err) {
    res.status(502).json({
      videos: [],
      isLive: false,
      error: err instanceof Error ? err.message : 'Channel fetch failed',
    });
  }
});

// PRIMARY: Full Video Details + High-Res Channel Logo + COMPLETE Description + Chapters + Captions + Related
app.get('/api/video/:videoId', async (req: Request, res: Response) => {
  const videoId = String(req.params.videoId || '').trim();
  if (!/^[a-zA-Z0-9_-]{6,20}$/.test(videoId)) {
    res.status(400).json({ error: 'Invalid video ID' });
    return;
  }
  try {
    const details = await fetchVideoDetailsInnertube(videoId);
    if (!details) {
      res.status(404).json({ error: 'Video not found' });
      return;
    }
    res.json(details);
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'Video lookup failed' });
  }
});

// Auto-discovered healthy Piped / Invidious CDN proxy pool
app.get('/api/proxy-pool', async (req: Request, res: Response) => {
  const force = req.query.refresh === '1';
  const pool = await getHealthyProxyPool(force);
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    ok: true,
    poTokenReady: isPoTokenCached(),
    count: pool.length,
    instances: pool,
  });
});

// Strictly proxied client-side fallback candidates (NEVER raw youtube.com or googlevideo.com)
app.get('/api/stream-candidates/:videoId', async (req: Request, res: Response) => {
  const videoId = String(req.params.videoId || '').trim();
  if (!/^[a-zA-Z0-9_-]{6,20}$/.test(videoId)) {
    res.status(400).json({ error: 'Invalid video ID' });
    return;
  }
  const quality = typeof req.query.quality === 'string' ? req.query.quality : '720p';
  const audioOnly = req.query.audioOnly === '1';
  const candidates = await buildProxiedCdnCandidates(videoId, audioOnly, quality);
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    videoId,
    poTokenReady: isPoTokenCached(),
    privacyLock: true,
    candidates,
  });
});

// Pre-resolve & cache yt-dlp stream URL in memory when video cards render or are clicked
app.get('/api/prefetch/:videoId', (req: Request, res: Response) => {
  const videoId = String(req.params.videoId || '').trim();
  if (!/^[a-zA-Z0-9_-]{6,20}$/.test(videoId)) {
    res.status(400).json({ error: 'Invalid video ID' });
    return;
  }
  const quality = typeof req.query.quality === 'string' ? req.query.quality : '720p';
  void resolveDirectStreamWithReport(videoId, quality, false).catch(() => {});
  res.status(202).json({ ok: true, videoId });
});

// PRIMARY: Multi-Engine PoToken + CDN Proxy Direct Stream Unblocker + HTTP Range Proxy
app.get('/api/stream/:videoId', async (req: Request, res: Response) => {
  const videoId = String(req.params.videoId || '').trim();
  if (!/^[a-zA-Z0-9_-]{6,20}$/.test(videoId)) {
    res.status(400).json({ error: 'Invalid video ID' });
    return;
  }

  const quality = typeof req.query.quality === 'string' ? req.query.quality : '720p';
  const audioOnly = req.query.audioOnly === '1';
  const preferredInstance = typeof req.query.instance === 'string' ? req.query.instance : undefined;

  abortOtherYtDlpProcesses(videoId);
  const reqAbort = new AbortController();
  req.on('close', () => reqAbort.abort());

  const { stream: resolved, triedEngines, poTokenActive } = await resolveDirectStreamWithReport(
    videoId,
    quality,
    audioOnly,
    preferredInstance,
    reqAbort.signal
  );

  if (reqAbort.signal.aborted || res.writableEnded) {
    return;
  }

  if (!resolved) {
    res.setHeader('X-PoToken-Active', poTokenActive ? '1' : '0');
    res.status(503).json({
      code: 'STREAM_BOT_GUARD',
      poTokenActive,
      triedEngines,
      error:
        'Upstream bot protection (LOGIN_REQUIRED) blocked anonymous raw stream extraction from this datacenter IP even with freshly minted BotGuard PoTokens across Innertube clients, @distube/ytdl-core, and the auto-discovered Piped/Invidious proxy pool.',
    });
    return;
  }

  const reqHeaders: Record<string, string> = {
    'User-Agent':
      'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
  };
  if (typeof req.headers.range === 'string') {
    reqHeaders.Range = req.headers.range;
  }

  try {
    const upstream = await fetch(resolved.url, {
      method: 'GET',
      headers: reqHeaders,
      signal: AbortSignal.any([AbortSignal.timeout(25000), reqAbort.signal]),
    });

    const contentType = (upstream.headers.get('content-type') || '').toLowerCase();
    if ((!upstream.ok && upstream.status !== 206) || contentType.includes('text/html')) {
      if (upstream.status === 403 || upstream.status === 410) {
        invalidateStreamCache(videoId);
      }
      res.status(502).json({
        code: 'UPSTREAM_STREAM_ERROR',
        source: resolved.source,
        error: contentType.includes('text/html')
          ? 'Upstream returned an HTML challenge page instead of media bytes'
          : `Stream origin returned HTTP ${upstream.status}`,
      });
      return;
    }

    const resolvedType = upstream.headers.get('content-type') || resolved.mimeType;
    res.status(upstream.status);
    res.setHeader('Content-Type', resolvedType.split(';')[0] || resolved.mimeType);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('X-Stream-Source', resolved.source);
    res.setHeader('X-PoToken-Active', poTokenActive ? '1' : '0');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cache-Control', 'no-store');

    for (const h of ['content-length', 'content-range']) {
      const val = upstream.headers.get(h);
      if (val) res.setHeader(h, val);
    }

    if (!upstream.body) {
      res.end();
      return;
    }

    const nodeStream = Readable.fromWeb(upstream.body as unknown as import('stream/web').ReadableStream);
    req.on('close', () => nodeStream.destroy());
    nodeStream.on('error', () => {
      if (!res.headersSent) res.status(502).end();
      else res.end();
    });
    nodeStream.pipe(res);
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Failed to proxy media stream',
    });
  }
});

// SSRF-safe external CORS proxy
app.get('/api/proxy', async (req: Request, res: Response) => {
  const rawUrl = typeof req.query.url === 'string' ? req.query.url : '';
  const check = isSafeProxyUrl(rawUrl);
  if (!check.safe) {
    res.status(400).json({ error: check.reason || 'Invalid URL' });
    return;
  }

  const reqHeaders: Record<string, string> = {
    'User-Agent': 'PipeStreamAI/1.0 (+https://pipestream.local)',
  };
  for (const name of ALLOWED_FORWARD_REQ_HEADERS) {
    const val = req.headers[name];
    if (typeof val === 'string') reqHeaders[name] = val;
  }

  try {
    const upstream = await fetchWithSafeRedirects(rawUrl, reqHeaders);
    res.status(upstream.status);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    for (const h of ALLOWED_FORWARD_RES_HEADERS) {
      const val = upstream.headers.get(h);
      if (val) res.setHeader(h, val);
    }
    if (!upstream.body) {
      res.end();
      return;
    }
    const nodeStream = Readable.fromWeb(upstream.body as unknown as import('stream/web').ReadableStream);
    req.on('close', () => nodeStream.destroy());
    nodeStream.on('error', () => {
      if (!res.headersSent) res.status(502).end();
      else res.end();
    });
    nodeStream.pipe(res);
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'Upstream fetch failed' });
  }
});

// Live English -> Hindi / Hinglish subtitle translator
app.post('/api/ai/translate-captions', async (req: Request, res: Response) => {
  const ai = getGeminiClient();
  if (!ai) {
    res.status(503).json({ error: 'Gemini AI is not configured on this server.' });
    return;
  }
  const target = req.body?.target === 'hinglish' ? 'hinglish' : 'hindi';
  const rawLines = Array.isArray(req.body?.lines) ? req.body.lines.slice(0, 60) : [];
  if (rawLines.length === 0) {
    res.json({ lines: [] });
    return;
  }

  const formatted = rawLines
    .map((l: unknown, i: number) => `${i}: ${String(l || '').slice(0, 220)}`)
    .join('\n');

  const stylePrompt =
    target === 'hindi'
      ? 'Translate each numbered English subtitle line into natural, crisp Hindi (Devanagari script). Keep meaning exact and short for video captions.'
      : 'Translate each numbered English subtitle line into natural, easy Hinglish (Hindi written in English letters mixed with simple English words). Keep lines short for video captions.';

  try {
    const interaction = await ai.interactions.create({
      model: 'gemini-3.5-flash-lite',
      system_instruction: `${stylePrompt} Output ONLY a JSON array of translated strings in the exact same order and length.`,
      input: formatted,
      store: false,
    });
    const raw = (interaction.output_text || '[]')
      .trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
    const parsed = JSON.parse(raw) as unknown;
    res.json({ lines: Array.isArray(parsed) ? parsed.map(String) : [] });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Caption translation failed',
    });
  }
});

// Built-in AI Video Copilot route
interface CopilotBody {
  mode?: 'summary' | 'timestamps' | 'chat';
  language?: 'english' | 'hinglish';
  question?: string;
  history?: Array<{ role: 'user' | 'assistant'; content: string }>;
  video?: {
    title?: string;
    channelName?: string;
    duration?: number;
    description?: string;
    chapters?: Array<{ title: string; start: number }>;
    transcript?: string;
  };
}

function formatSecs(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

app.post('/api/ai/copilot', async (req: Request, res: Response) => {
  const ai = getGeminiClient();
  if (!ai) {
    res.status(503).json({
      error: 'Gemini AI is not configured on this server. Add GEMINI_API_KEY in Settings > Secrets.',
      code: 'AI_NOT_CONFIGURED',
    });
    return;
  }

  const body = (req.body || {}) as CopilotBody;
  const mode = body.mode || 'summary';
  const language = body.language === 'hinglish' ? 'hinglish' : 'english';
  const video = body.video;

  if (!video || !video.title) {
    res.status(400).json({ error: 'Video context with title is required.' });
    return;
  }

  const chaptersText =
    Array.isArray(video.chapters) && video.chapters.length > 0
      ? video.chapters.slice(0, 40).map((c) => `[${formatSecs(c.start)}] ${c.title}`).join('\n')
      : 'No official chapters provided.';

  const descriptionText = (video.description || '').slice(0, 5000);
  const transcriptText = (video.transcript || '').slice(0, 12000);

  const langRule =
    language === 'hinglish'
      ? 'Respond in crisp, natural Hinglish (easy Hindi written in English script mixed with everyday English words). Keep it concise and scannable.'
      : 'Respond in crisp, clear English. Keep it concise and scannable.';

  const systemInstruction = `You are PipeStream AI, a focused video copilot inside a distraction-free streaming player.
${langRule}
Only ground answers in the provided video title, description, chapters, and transcript. If a detail is not in the video context, say so honestly.
Format timestamps as [MM:SS] or [H:MM:SS] so they become clickable jump links.`;

  const contextBlock = `VIDEO TITLE: ${video.title}
CHANNEL: ${video.channelName || 'Unknown'}
DURATION: ${formatSecs(video.duration || 0)}
CHAPTERS:
${chaptersText}

DESCRIPTION:
${descriptionText || '(No description)'}

TRANSCRIPT EXCERPT:
${transcriptText || '(Transcript unavailable — summarize using title, description, and chapters)'}`;

  let prompt = '';
  if (mode === 'summary') {
    prompt = `${contextBlock}\n\nTASK: Write a 30-second Quick Summary using 4 to 6 crisp bullet points starting with "• ".`;
  } else if (mode === 'timestamps') {
    prompt = `${contextBlock}\n\nTASK: Extract 4 to 7 Key Timestamps formatted strictly as:\n[MM:SS] Short topic title — one-line takeaway`;
  } else {
    const question = (body.question || '').trim().slice(0, 600);
    if (!question) {
      res.status(400).json({ error: 'Please enter a question about the video.' });
      return;
    }
    const recentHistory = Array.isArray(body.history)
      ? body.history.slice(-6).map((m) => `${m.role === 'user' ? 'Viewer' : 'Copilot'}: ${m.content.slice(0, 500)}`).join('\n')
      : '';
    prompt = `${contextBlock}\n${recentHistory ? `\nRECENT CONVERSATION:\n${recentHistory}\n` : ''}\nVIEWER QUESTION: ${question}\n\nTASK: Answer clearly using the video context above.`;
  }

  try {
    const interaction = await ai.interactions.create({
      model: 'gemini-3.5-flash-lite',
      system_instruction: systemInstruction,
      input: prompt,
      store: false,
    });
    const text = interaction.output_text?.trim();
    if (!text) {
      res.status(502).json({ error: 'AI returned an empty response.' });
      return;
    }
    res.json({ reply: text, mode, language });
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : 'AI request failed';
    res.status(502).json({ error: `AI request failed: ${rawMsg}` });
  }
});

// Full-App Voice + Text AI Controller (fast gemini-3.5-flash-lite!)
app.post('/api/ai/command', async (req: Request, res: Response) => {
  const ai = getGeminiClient();
  if (!ai) {
    res.status(503).json({
      error: 'Gemini AI is not configured on this server. Add GEMINI_API_KEY in Settings > Secrets.',
    });
    return;
  }

  const command = typeof req.body?.command === 'string' ? req.body.command.trim().slice(0, 600) : '';
  const state = req.body?.state || {};
  if (!command) {
    res.status(400).json({ error: 'Please enter or speak a command.' });
    return;
  }

  const systemInstruction = `You are PipeStream AI's full-app voice & text controller.
Understand English, Hindi, and Hinglish commands effortlessly.
Return a JSON object containing:
- "reply": Short, friendly confirmation message in natural Hinglish (1 sentence max).
- "actions": Array of structured UI/player actions to execute live.

Available action types:
1. { "type": "search_and_play", "query": "search query" }
2. { "type": "search", "query": "search query" }
3. { "type": "play" } / { "type": "pause" } / { "type": "toggle_play" }
4. { "type": "seek_relative", "seconds": 600 }
5. { "type": "seek_to", "seconds": 120 }
6. { "type": "set_speed", "speed": 2 }
7. { "type": "set_quality", "quality": "720p" }
8. { "type": "set_audio_only", "enabled": true }
9. { "type": "set_battery_saver", "enabled": true }
10. { "type": "subscribe" }
11. { "type": "like_video" } / { "type": "dislike_video" } / { "type": "save_watch_later" }
12. { "type": "summarize_video", "language": "hinglish" }
13. { "type": "key_timestamps", "language": "hinglish" }
14. { "type": "navigate", "route": "home" | "subscriptions" | "library" | "settings" }
15. { "type": "set_sleep_timer", "minutes": 30 }
16. { "type": "boost_route" }
17. { "type": "none" }

Always return valid JSON matching the schema.`;

  const prompt = `CURRENT APP STATE: ${JSON.stringify(state)}
USER COMMAND: "${command}"`;

  try {
    const interaction = await ai.interactions.create({
      model: 'gemini-3.5-flash-lite',
      system_instruction: systemInstruction,
      input: prompt,
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            reply: { type: 'string' },
            actions: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  type: { type: 'string' },
                  query: { type: 'string' },
                  seconds: { type: 'number' },
                  speed: { type: 'number' },
                  quality: { type: 'string' },
                  enabled: { type: 'boolean' },
                  route: { type: 'string' },
                  minutes: { type: 'number' },
                  language: { type: 'string' },
                },
                required: ['type'],
              },
            },
          },
          required: ['reply', 'actions'],
        },
      },
    });

    const rawText = interaction.output_text?.trim() || '{}';
    const cleaned = rawText
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
    const parsed = JSON.parse(cleaned) as { reply?: string; actions?: Array<Record<string, unknown>> };
    res.json({
      reply: parsed.reply || 'Done! Action execute kar diya.',
      actions: Array.isArray(parsed.actions) ? parsed.actions : [{ type: 'none' }],
    });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'AI command failed',
    });
  }
});

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.use((_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`PipeStream AI server listening on http://0.0.0.0:${PORT} (local: http://127.0.0.1:${PORT})`);
    const nets = os.networkInterfaces();
    for (const [name, addrs] of Object.entries(nets)) {
      if (!addrs) continue;
      for (const addr of addrs) {
        if (addr.family === 'IPv4' && !addr.internal) {
          console.log(`  LAN / Wi-Fi (${name}): http://${addr.address}:${PORT}`);
        }
      }
    }
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
