import { execFile, spawn, type ChildProcess } from 'child_process';
import fs from 'fs';
import { createRequire } from 'module';
import os from 'os';
import path from 'path';
import { promisify } from 'util';
import { Innertube, Log } from 'youtubei.js';

const execFileAsync = promisify(execFile);
const YT_DLP_BIN = (() => {
  const localBin = path.join(os.homedir(), '.local', 'bin', 'yt-dlp');
  if (fs.existsSync(localBin)) return localBin;
  if (fs.existsSync('/usr/local/bin/yt-dlp')) return '/usr/local/bin/yt-dlp';
  return 'yt-dlp';
})();
import type {
  ChannelSummary,
  VideoCaption,
  VideoChapter,
  VideoDetails,
  VideoSummary,
} from '../types/pipestream.ts';
import { getPoTokenSession, isPoTokenCached } from './poTokenService.ts';
import { getHealthyProxyPool } from './proxyPool.ts';

// Silence noisy parser introspection warnings from youtubei.js
Log.setLevel(Log.Level.ERROR);

const requireFromHere = createRequire(import.meta.url);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let ytdlModule: any = null;
try {
  ytdlModule = requireFromHere('@distube/ytdl-core');
} catch {
  ytdlModule = null;
}

let primaryClientPromise: Promise<Innertube> | null = null;
let cachedStreamYt: { key: string; yt: Innertube } | null = null;

export function getPrimaryInnertube(): Promise<Innertube> {
  if (!primaryClientPromise) {
    primaryClientPromise = Innertube.create({
      retrieve_player: false,
      generate_session_locally: true,
    }).catch((err) => {
      primaryClientPromise = null;
      throw err;
    });
  }
  return primaryClientPromise;
}

export function wrapImageProxy(rawUrl: string | undefined): string {
  if (!rawUrl) return '';
  let url = rawUrl.trim();
  if (url.startsWith('//')) url = `https:${url}`;
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    if (
      host.endsWith('ytimg.com') ||
      host.endsWith('ggpht.com') ||
      host.endsWith('googleusercontent.com')
    ) {
      return `/api/image-proxy?url=${encodeURIComponent(parsed.toString())}`;
    }
    return parsed.toString();
  } catch {
    return '';
  }
}

function parseDurationTextToSeconds(text: string | undefined): number {
  if (!text) return 0;
  const parts = text.trim().split(':').map((p) => Number(p));
  if (parts.some((n) => !Number.isFinite(n))) return 0;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 1) return parts[0];
  return 0;
}

function parseViewCountNumber(text: string | undefined): number | undefined {
  if (!text) return undefined;
  const digits = text.replace(/[^\d]/g, '');
  if (!digits) return undefined;
  const n = Number(digits);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

export function extractChaptersFromDescription(description: string): VideoChapter[] {
  if (!description) return [];
  const lines = description.split(/\r?\n/);
  const chapters: VideoChapter[] = [];
  const seen = new Set<number>();

  for (const raw of lines) {
    const line = raw.trim();
    const match = line.match(/^(?:\[)?(?:(\d{1,2}):)?(\d{1,2}):(\d{2})(?:\])?\s*[-–—:|]?\s*(.+)$/);
    if (!match) continue;
    const h = match[1] ? Number(match[1]) : 0;
    const m = Number(match[2]);
    const s = Number(match[3]);
    if (m >= 60 || s >= 60) continue;
    const start = h * 3600 + m * 60 + s;
    const title = match[4].trim().slice(0, 80);
    if (!title || seen.has(start)) continue;
    seen.add(start);
    chapters.push({ title, start });
    if (chapters.length >= 40) break;
  }

  return chapters.sort((a, b) => a.start - b.start);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function mapInnertubeVideo(node: any): VideoSummary | null {
  if (!node) return null;

  const id: string = node.id || node.video_id || node.content_id || '';
  if (!id || typeof id !== 'string') return null;

  const isShortNode =
    node.type === 'ShortsLockupView' ||
    node.type === 'ReelItem' ||
    Boolean(node.is_short);

  let title = '';
  if (typeof node.title === 'string') title = node.title;
  else if (node.title?.text) title = String(node.title.text);
  else if (node.metadata?.title?.text) title = String(node.metadata.title.text);
  else if (node.overlay_metadata?.primary_text?.content) {
    title = String(node.overlay_metadata.primary_text.content);
  } else if (typeof node.title?.toString === 'function') {
    const str = node.title.toString();
    if (str && str !== '[object Object]') title = str;
  }
  if (!title) return null;

  const rawThumbs =
    node.thumbnails ||
    node.thumbnail ||
    node.content_image?.image?.sources ||
    (Array.isArray(node.content_image?.image) ? node.content_image.image : []) ||
    [];
  const bestThumbObj = Array.isArray(rawThumbs) ? rawThumbs[0] : undefined;
  const rawThumbUrl =
    bestThumbObj?.url ||
    `https://i.ytimg.com/vi/${id}/hq720.jpg`;

  const lockupRows = node.metadata?.metadata?.metadata_rows;
  const lockupAuthor =
    Array.isArray(lockupRows) && lockupRows[0]?.metadata_parts?.[0]?.text
      ? typeof lockupRows[0].metadata_parts[0].text === 'string'
        ? lockupRows[0].metadata_parts[0].text
        : lockupRows[0].metadata_parts[0].text?.text
      : undefined;

  const authorName =
    node.author?.name ||
    node.short_byline?.text ||
    node.channel?.name ||
    lockupAuthor ||
    (isShortNode ? 'Creator' : 'Channel');

  const authorId =
    node.author?.id ||
    node.author?.endpoint?.payload?.browseId ||
    authorName;

  // High-res real channel logo extraction across Video & LockupView shapes
  const lockupAvatarUrl =
    node.metadata?.image?.avatar?.image?.sources?.[0]?.url ||
    node.metadata?.image?.avatar?.image?.[0]?.url ||
    node.metadata?.image?.decorated_avatar_view?.avatar?.image?.sources?.[0]?.url ||
    node.metadata?.image?.decorated_avatar_view?.avatar?.image?.[0]?.url ||
    undefined;

  const authorThumb =
    node.author?.thumbnails?.[0]?.url ||
    node.channel_thumbnail?.thumbnails?.[0]?.url ||
    lockupAvatarUrl ||
    undefined;

  let duration = 0;
  if (typeof node.duration?.seconds === 'number') {
    duration = node.duration.seconds;
  } else if (typeof node.length_seconds === 'number') {
    duration = node.length_seconds;
  } else if (typeof node.duration?.text === 'string') {
    duration = parseDurationTextToSeconds(node.duration.text);
  } else if (Array.isArray(node.content_image?.overlays)) {
    for (const ov of node.content_image.overlays) {
      for (const badge of ov?.badges || []) {
        if (typeof badge?.text === 'string' && /^\d+:\d{2}(:\d{2})?$/.test(badge.text.trim())) {
          duration = parseDurationTextToSeconds(badge.text.trim());
          break;
        }
      }
      if (duration > 0) break;
    }
  } else if (isShortNode) {
    duration = 45;
  }

  const lockupPublished =
    Array.isArray(lockupRows) && lockupRows[1]?.metadata_parts
      ? lockupRows[1].metadata_parts
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          .map((p: any) => (typeof p?.text === 'string' ? p.text : p?.text?.text || ''))
          .filter(Boolean)
          .join(' · ')
      : '';

  const publishedText =
    node.published?.text ||
    node.published_time?.text ||
    node.short_view_count?.text ||
    lockupPublished ||
    '';

  const viewsText =
    node.short_view_count?.text ||
    node.view_count?.text ||
    undefined;

  const description =
    node.description_snippet?.text ||
    node.snippets?.[0]?.text?.text ||
    '';

  const hasShortSignal =
    isShortNode ||
    (duration > 0 && duration < 65) ||
    /#shorts?\b/i.test(title);

  return {
    id,
    title,
    url: hasShortSignal ? `/shorts/${id}` : `/watch?v=${id}`,
    thumbnail: wrapImageProxy(rawThumbUrl),
    channelId: String(authorId),
    channelName: String(authorName),
    channelAvatar: authorThumb ? wrapImageProxy(authorThumb) : undefined,
    channelVerified: Boolean(node.author?.is_verified || node.author?.is_verified_artist),
    duration,
    publishedText: String(publishedText || ''),
    viewsText: viewsText ? String(viewsText) : undefined,
    views: parseViewCountNumber(viewsText),
    description: String(description || ''),
    isShort: hasShortSignal,
    isDemo: false,
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function mapInnertubeChannel(node: any): ChannelSummary | null {
  if (!node) return null;
  const id = node.id || node.author?.id || '';
  const name = node.author?.name || node.title?.text || '';
  if (!id || !name) return null;
  const avatarRaw =
    node.author?.thumbnails?.[0]?.url ||
    node.thumbnails?.[0]?.url ||
    undefined;
  const subscribersText =
    node.video_count?.text ||
    node.subscriber_count?.text ||
    node.short_byline?.text ||
    undefined;
  return {
    id: String(id),
    name: String(name),
    avatar: avatarRaw ? wrapImageProxy(avatarRaw) : undefined,
    subscribersText: subscribersText ? String(subscribersText) : undefined,
    verified: Boolean(node.author?.is_verified || node.is_verified),
    description: node.description_snippet?.text || undefined,
  };
}

export async function getSearchSuggestionsInnertube(query: string): Promise<string[]> {
  const q = query.trim();
  if (!q) return [];
  const yt = await getPrimaryInnertube();
  const list = await yt.getSearchSuggestions(q);
  return Array.isArray(list) ? list.slice(0, 8).map(String) : [];
}

export async function searchInnertubeWithChannels(
  query: string,
  allowShorts: boolean,
  limit = 24,
  filters?: { uploadDate?: string; duration?: string }
): Promise<{ videos: VideoSummary[]; channels: ChannelSummary[] }> {
  const yt = await getPrimaryInnertube();

  const searchOpts: Record<string, string> = {};
  if (!allowShorts) searchOpts.type = 'video';
  if (filters?.uploadDate && filters.uploadDate !== 'all') {
    searchOpts.upload_date = filters.uploadDate;
  }
  if (filters?.duration && filters.duration !== 'all') {
    searchOpts.duration = filters.duration;
  }

  const res =
    Object.keys(searchOpts).length > 0
      ? await yt.search(query, searchOpts as never)
      : await yt.search(query);

  const channels: ChannelSummary[] = [];
  const seenCh = new Set<string>();
  for (const ch of res.channels || []) {
    const mapped = mapInnertubeChannel(ch);
    if (mapped && !seenCh.has(mapped.id)) {
      seenCh.add(mapped.id);
      channels.push(mapped);
    }
    if (channels.length >= 3) break;
  }

  const results: VideoSummary[] = [];
  const seen = new Set<string>();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const pushNode = (node: any) => {
    const mapped = mapInnertubeVideo(node);
    if (!mapped || seen.has(mapped.id)) return;
    if (!allowShorts && mapped.isShort) return;
    seen.add(mapped.id);
    results.push(mapped);
  };

  if (allowShorts) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    for (const item of (res.results || []) as any[]) {
      if (item?.type === 'ReelShelf' || item?.type === 'RichSection' || item?.type === 'Shelf') {
        const inner = item.items || item.content?.items || [];
        for (const r of inner) {
          pushNode(r);
          if (results.length >= limit) break;
        }
      } else if (
        item?.type === 'Video' ||
        item?.type === 'ShortsLockupView' ||
        item?.type === 'ReelItem' ||
        item?.type === 'LockupView'
      ) {
        pushNode(item);
      }
      if (results.length >= limit) break;
    }
  }

  for (const v of res.videos || []) {
    pushNode(v);
    if (results.length >= limit) break;
  }

  // Enrich missing channel avatars from matched channel card (for instant crisp logos)
  if (channels.length > 0) {
    const avatarByName = new Map(
      channels.filter((c) => c.avatar).map((c) => [c.name.toLowerCase(), c.avatar!])
    );
    for (const v of results) {
      if (!v.channelAvatar) {
        const matched = avatarByName.get(v.channelName.toLowerCase());
        if (matched) v.channelAvatar = matched;
      }
    }
  }

  return { videos: results, channels };
}

export async function searchInnertube(
  query: string,
  allowShorts: boolean,
  limit = 24
): Promise<VideoSummary[]> {
  const { videos } = await searchInnertubeWithChannels(query, allowShorts, limit);
  return videos;
}

export async function fetchTrendingInnertube(limit = 24): Promise<VideoSummary[]> {
  const queries = [
    'technology review documentary 2026',
    'science engineering explained long video',
    'gaming gameplay india latest',
  ];
  const yt = await getPrimaryInnertube();
  const buckets = await Promise.allSettled(
    queries.map((q) => yt.search(q, { type: 'video' }))
  );

  const merged: VideoSummary[] = [];
  const seen = new Set<string>();

  const perBucket = Math.ceil(limit / queries.length);
  for (const b of buckets) {
    if (b.status !== 'fulfilled') continue;
    let added = 0;
    for (const node of b.value.videos || []) {
      const mapped = mapInnertubeVideo(node);
      if (!mapped || seen.has(mapped.id)) continue;
      if (mapped.isShort || (mapped.duration > 0 && mapped.duration < 65)) continue;
      seen.add(mapped.id);
      merged.push(mapped);
      added++;
      if (added >= perBucket) break;
    }
  }

  return merged.slice(0, limit);
}

export async function fetchChannelVideosInnertube(
  channelId: string,
  limit = 16
): Promise<{ videos: VideoSummary[]; channelAvatar?: string; channelName?: string }> {
  const yt = await getPrimaryInnertube();
  const channel = await yt.getChannel(channelId);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const meta = (channel.metadata || {}) as any;
  const chAvatarRaw =
    meta.avatar?.[0]?.url ||
    meta.avatar?.thumbnails?.[0]?.url ||
    undefined;
  const chAvatar = chAvatarRaw ? wrapImageProxy(chAvatarRaw) : undefined;
  const chName = meta.title || undefined;

  const videosTab = await channel.getVideos();
  const out: VideoSummary[] = [];
  const seen = new Set<string>();
  for (const node of videosTab.videos || []) {
    const mapped = mapInnertubeVideo(node);
    if (!mapped || seen.has(mapped.id)) continue;
    if (mapped.isShort || (mapped.duration > 0 && mapped.duration < 65)) continue;
    if (!mapped.channelAvatar && chAvatar) mapped.channelAvatar = chAvatar;
    if (chName && (!mapped.channelName || mapped.channelName === 'Channel')) {
      mapped.channelName = chName;
    }
    if (mapped.channelId === mapped.channelName) mapped.channelId = channelId;
    seen.add(mapped.id);
    out.push(mapped);
    if (out.length >= limit) break;
  }
  return { videos: out, channelAvatar: chAvatar, channelName: chName };
}

export async function fetchVideoDetailsInnertube(videoId: string): Promise<VideoDetails | null> {
  const yt = await getPrimaryInnertube();
  const info = await yt.getInfo(videoId);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const bi = (info.basic_info || {}) as any;

  const title = info.primary_info?.title?.text || bi.title || '';
  if (!title) return null;

  // Complete, untruncated real video description
  const description =
    info.secondary_info?.description?.text ||
    bi.short_description ||
    '';

  const channelName =
    info.secondary_info?.owner?.author?.name ||
    bi.author ||
    'Channel';
  const channelId =
    info.secondary_info?.owner?.author?.id ||
    bi.channel_id ||
    channelName;
  const channelAvatar =
    info.secondary_info?.owner?.author?.thumbnails?.[0]?.url || undefined;

  const duration = Number(bi.duration) || 0;
  const publishedText = info.primary_info?.published?.text || '';
  const viewsText =
    info.primary_info?.view_count?.view_count?.text ||
    info.primary_info?.view_count?.short_view_count?.text ||
    undefined;
  const views =
    typeof bi.view_count === 'number'
      ? bi.view_count
      : parseViewCountNumber(viewsText);
  const likes = typeof bi.like_count === 'number' ? bi.like_count : undefined;

  const relatedVideos: VideoSummary[] = [];
  const seenRel = new Set<string>([videoId]);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const item of (info.watch_next_feed || []) as any[]) {
    const mapped = mapInnertubeVideo(item);
    if (!mapped || seenRel.has(mapped.id)) continue;
    if (mapped.isShort || (mapped.duration > 0 && mapped.duration < 65)) continue;
    seenRel.add(mapped.id);
    relatedVideos.push(mapped);
    if (relatedVideos.length >= 16) break;
  }

  const captions: VideoCaption[] = (info.captions?.caption_tracks || []).map((t) => ({
    url: t.base_url ? `/api/proxy?url=${encodeURIComponent(t.base_url)}` : '',
    name: t.name?.text || t.language_code || 'Captions',
    code: t.language_code || 'en',
  }));

  const chapters = extractChaptersFromDescription(description);
  const thumbUrl =
    bi.thumbnail?.[0]?.url || `https://i.ytimg.com/vi/${videoId}/hq720.jpg`;

  return {
    id: videoId,
    title: String(title),
    thumbnail: wrapImageProxy(thumbUrl),
    channelId: String(channelId),
    channelName: String(channelName),
    channelAvatar: channelAvatar ? wrapImageProxy(channelAvatar) : undefined,
    duration,
    publishedText: String(publishedText),
    views,
    viewsText: viewsText ? String(viewsText) : undefined,
    likes,
    description: String(description),
    videoStreams: [
      { url: `/api/stream/${encodeURIComponent(videoId)}?quality=144p`, quality: '144p Data Saver', height: 144, mimeType: 'video/mp4' },
      { url: `/api/stream/${encodeURIComponent(videoId)}?quality=360p`, quality: '360p (Hotspot)', height: 360, mimeType: 'video/mp4', itag: 18 },
      { url: `/api/stream/${encodeURIComponent(videoId)}?quality=480p`, quality: '480p', height: 480, mimeType: 'video/mp4' },
      { url: `/api/stream/${encodeURIComponent(videoId)}?quality=720p`, quality: '720p HD', height: 720, mimeType: 'video/mp4', itag: 22 },
      { url: `/api/stream/${encodeURIComponent(videoId)}?quality=1080p`, quality: '1080p Full HD', height: 1080, mimeType: 'video/mp4' },
    ],
    audioStreams: [
      { url: `/api/stream/${encodeURIComponent(videoId)}?audioOnly=1&quality=high`, quality: '160k+ HD Audio', bitrate: 160000, mimeType: 'audio/mp4', audioOnly: true },
      { url: `/api/stream/${encodeURIComponent(videoId)}?audioOnly=1&quality=low`, quality: '64k Audio (Battery)', bitrate: 64000, mimeType: 'audio/mp4', audioOnly: true },
    ],
    captions,
    chapters,
    relatedVideos,
    instanceUsed: 'Built-in Multi-Engine (Innertube + ytdl-core)',
  };
}

export interface ResolvedStreamResult {
  url: string;
  mimeType: string;
  source: string;
  quality?: string;
  audioUrl?: string;
}

export interface StreamResolutionOutcome {
  stream: ResolvedStreamResult | null;
  triedEngines: string[];
  poTokenActive: boolean;
}

const streamCache = new Map<string, { expiresAt: number; result: ResolvedStreamResult }>();
const inFlightResolutions = new Map<string, Promise<StreamResolutionOutcome>>();
const activeYtDlpProcesses = new Map<string, Set<ChildProcess>>();

export function invalidateStreamCache(videoId: string): void {
  for (const key of streamCache.keys()) {
    if (key.startsWith(`${videoId}:`)) {
      streamCache.delete(key);
    }
  }
}

export function abortOtherYtDlpProcesses(keepVideoId?: string): void {
  for (const [vid, procs] of activeYtDlpProcesses.entries()) {
    if (keepVideoId && vid === keepVideoId) continue;
    for (const proc of procs) {
      try {
        proc.kill('SIGKILL');
      } catch {
        // ignore already exited
      }
    }
    activeYtDlpProcesses.delete(vid);
  }
}

export const FALLBACK_PUBLIC_INSTANCES: Array<{ url: string; type: 'piped' | 'invidious'; label: string }> = [
  { url: 'https://api.piped.private.coffee', type: 'piped', label: 'Piped PrivateCoffee' },
  { url: 'https://pipedapi.kavin.rocks', type: 'piped', label: 'Piped Kavin' },
  { url: 'https://invidious.nerdvpn.de', type: 'invidious', label: 'Invidious NerdVPN' },
  { url: 'https://invidious.tiekoetter.com', type: 'invidious', label: 'Invidious Tiekoetter' },
  { url: 'https://yewtu.be', type: 'invidious', label: 'Invidious Yewtu.be' },
];

async function extractWithYtDlp(
  videoId: string,
  targetHeight: number,
  quality: string,
  audioOnly: boolean,
  signal?: AbortSignal
): Promise<ResolvedStreamResult | null> {
  const formatSelector = audioOnly
    ? quality === 'low'
      ? 'worstaudio[ext=m4a]/bestaudio[ext=m4a]/bestaudio'
      : 'bestaudio[ext=m4a]/bestaudio'
    : '18/b[ext=mp4][vcodec^=avc1]/b[ext=mp4]';

  const args = [
    '--no-warnings',
    '--no-check-certificates',
    '--socket-timeout',
    '15',
    '--js-runtimes',
    `node:${process.execPath}`,
    '-f',
    formatSelector,
    '-g',
    '--no-playlist',
    `https://www.youtube.com/watch?v=${videoId}`,
  ];

  const stdout = await new Promise<string>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('Aborted'));
      return;
    }

    const child = spawn(YT_DLP_BIN, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let procs = activeYtDlpProcesses.get(videoId);
    if (!procs) {
      procs = new Set();
      activeYtDlpProcesses.set(videoId, procs);
    }
    procs.add(child);

    let out = '';
    let settled = false;

    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      const set = activeYtDlpProcesses.get(videoId);
      if (set) {
        set.delete(child);
        if (set.size === 0) activeYtDlpProcesses.delete(videoId);
      }
    };

    const onAbort = () => {
      if (settled) return;
      settled = true;
      try {
        child.kill('SIGKILL');
      } catch {
        // ignore
      }
      cleanup();
      reject(new Error('Aborted'));
    };

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        child.kill('SIGKILL');
      } catch {
        // ignore
      }
      cleanup();
      reject(new Error('yt-dlp timeout'));
    }, 25000);

    signal?.addEventListener('abort', onAbort, { once: true });

    child.stdout?.on('data', (chunk: Buffer) => {
      out += chunk.toString('utf8');
    });

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (code === 0 && out.trim()) {
        resolve(out);
      } else {
        reject(new Error(`yt-dlp exited with code ${code}`));
      }
    });
  });

  const url =
    stdout
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => /^https?:\/\//i.test(l)) || '';
  if (!url) return null;

  const isHls = url.includes('.m3u8');
  const mimeType = audioOnly
    ? 'audio/mp4'
    : isHls
      ? 'application/vnd.apple.mpegurl'
      : 'video/mp4';

  const qualityLabel = audioOnly
    ? quality === 'low'
      ? 'Audio M4A (Low)'
      : 'Audio M4A (HD)'
    : `${targetHeight}p`;

  return {
    url,
    mimeType,
    source: 'yt-dlp (~/.local/bin/yt-dlp)',
    quality: qualityLabel,
  };
}

export async function resolveDirectStreamWithReport(
  videoId: string,
  quality: string,
  audioOnly: boolean,
  preferredInstance?: string,
  signal?: AbortSignal
): Promise<StreamResolutionOutcome> {
  const cacheKey = `${videoId}:${quality}:${audioOnly ? 'a' : 'v'}:${preferredInstance || ''}`;
  const cached = streamCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return {
      stream: cached.result,
      triedEngines: [cached.result.source],
      poTokenActive: isPoTokenCached(),
    };
  }

  const existing = inFlightResolutions.get(cacheKey);
  if (existing) {
    return existing;
  }

  const work = (async (): Promise<StreamResolutionOutcome> => {
    const triedEngines: string[] = [];
    const targetHeight = parseInt(quality, 10) || 720;

    // Tier 0: ~/.local/bin/yt-dlp primary resolver (15-minute cache)
    triedEngines.push('yt-dlp');
    try {
      const ytDlpResult = await extractWithYtDlp(videoId, targetHeight, quality, audioOnly, signal);
      if (ytDlpResult) {
        streamCache.set(cacheKey, { expiresAt: Date.now() + 15 * 60_000, result: ytDlpResult });
        return { stream: ytDlpResult, triedEngines, poTokenActive: isPoTokenCached() };
      }
    } catch {
      if (signal?.aborted) {
        return { stream: null, triedEngines, poTokenActive: isPoTokenCached() };
      }
      // Fall through to youtubei.js PoToken fallback
    }

  // Tier 1: Server BotGuard PoToken (bgutils-js + jsdom) + Innertube clients
  const poSession = await getPoTokenSession();
  const poTokenActive = Boolean(poSession?.sessionPoToken);
  const videoPoToken = poSession ? await poSession.mintForVideo(videoId) : null;

  const clientKeys = [
    'ANDROID_VR',
    'IOS',
    'TV_EMBEDDED',
    'WEB_EMBEDDED',
    'VISIONOS',
    'ANDROID',
    'TV',
    'MWEB',
    'WEB',
  ] as const;

  let sharedYt: Innertube | null = null;
  const poCacheKey = poSession
    ? `${poSession.visitorData.slice(0, 24)}:${poSession.sessionPoToken.slice(0, 24)}`
    : 'anon';
  if (cachedStreamYt && cachedStreamYt.key === poCacheKey) {
    sharedYt = cachedStreamYt.yt;
  } else {
    try {
      sharedYt = await Innertube.create({
        retrieve_player: true,
        generate_session_locally: !poSession,
        ...(poSession
          ? {
              po_token: poSession.sessionPoToken,
              visitor_data: poSession.visitorData,
            }
          : {}),
      });
      cachedStreamYt = { key: poCacheKey, yt: sharedYt };
    } catch {
      sharedYt = null;
    }
  }

  if (sharedYt) {
    for (const ct of clientKeys) {
      triedEngines.push(poTokenActive ? `Innertube+PoToken:${ct}` : `Innertube:${ct}`);
      try {
        const info = await sharedYt.getBasicInfo(videoId, {
          client: ct as never,
          ...(videoPoToken ? { po_token: videoPoToken } : {}),
        });
        const sd = info.streaming_data;
        if (!sd) continue;

        if (audioOnly) {
          const audioFormats = (sd.adaptive_formats || []).filter((f) =>
            f.mime_type?.startsWith('audio/')
          );
          if (audioFormats.length > 0) {
            audioFormats.sort((a, b) =>
              quality === 'low'
                ? (a.bitrate || 0) - (b.bitrate || 0)
                : (b.bitrate || 0) - (a.bitrate || 0)
            );
            const chosen = audioFormats[0];
            const deciphered = chosen.url || (await chosen.decipher(sharedYt.session.player));
            if (deciphered) {
              const res: ResolvedStreamResult = {
                url: deciphered,
                mimeType: chosen.mime_type?.split(';')[0] || 'audio/mp4',
                source: poTokenActive ? `Innertube+PoToken (${ct})` : `Innertube (${ct})`,
                quality: `${Math.round((chosen.bitrate || 160000) / 1000)}k`,
              };
              streamCache.set(cacheKey, { expiresAt: Date.now() + 5 * 60_000, result: res });
              return { stream: res, triedEngines, poTokenActive };
            }
          }
        } else {
          // Prefer reliable muxed MP4 itag 18 (360p) or 22 (720p) for instant HTML5 playback
          const muxed = (sd.formats || []).slice();
          if (muxed.length > 0) {
            muxed.sort((a, b) => {
              const aDiff = Math.abs((a.height || 360) - targetHeight);
              const bDiff = Math.abs((b.height || 360) - targetHeight);
              if (aDiff !== bDiff) return aDiff - bDiff;
              const aPref = a.itag === 22 || a.itag === 18 ? 0 : 1;
              const bPref = b.itag === 22 || b.itag === 18 ? 0 : 1;
              return aPref - bPref;
            });
            const chosen = muxed[0];
            const deciphered = chosen.url || (await chosen.decipher(sharedYt.session.player));
            if (deciphered) {
              const res: ResolvedStreamResult = {
                url: deciphered,
                mimeType: chosen.mime_type?.split(';')[0] || 'video/mp4',
                source: poTokenActive ? `Innertube+PoToken (${ct})` : `Innertube (${ct})`,
                quality: chosen.quality_label || `${chosen.height || 360}p`,
              };
              streamCache.set(cacheKey, { expiresAt: Date.now() + 5 * 60_000, result: res });
              return { stream: res, triedEngines, poTokenActive };
            }
          }
        }
      } catch {
        // Continue to next Innertube client
      }
    }
  }

  // Tier 2: @distube/ytdl-core v5 backup extractor
  if (ytdlModule?.Ytdl && ytdlModule?.chooseFormat) {
    triedEngines.push('@distube/ytdl-core');
    try {
      const ytdl = new ytdlModule.Ytdl();
      const info = await ytdl.getInfo(videoId);
      const chosen = audioOnly
        ? ytdlModule.chooseFormat(info.formats, {
            quality: quality === 'low' ? 'lowestaudio' : 'highestaudio',
            filter: 'audioonly',
          })
        : ytdlModule.chooseFormat(info.formats, {
            quality: targetHeight <= 360 ? 'lowest' : 'highest',
            filter: 'audioandvideo',
          });
      if (chosen?.url) {
        const res: ResolvedStreamResult = {
          url: String(chosen.url),
          mimeType: String(chosen.mimeType || (audioOnly ? 'audio/mp4' : 'video/mp4')).split(';')[0],
          source: '@distube/ytdl-core v5',
          quality: chosen.qualityLabel || (audioOnly ? 'HD Audio' : 'MP4'),
        };
        streamCache.set(cacheKey, { expiresAt: Date.now() + 5 * 60_000, result: res });
        return { stream: res, triedEngines, poTokenActive };
      }
    } catch {
      // Continue to Tier 3 auto-discovered CDN proxy pool
    }
  }

  // Tier 3: Auto-discovered healthy Piped & Invidious CDN Proxy Pool (local=true verified!)
  const discoveredPool = await getHealthyProxyPool();
  const candidates: Array<{ url: string; type: 'piped' | 'invidious'; label: string }> = [
    ...discoveredPool.map((d) => ({ url: d.url, type: d.type, label: d.label })),
  ];
  if (preferredInstance && preferredInstance.startsWith('http') && !preferredInstance.includes('builtin')) {
    const cleanPref = preferredInstance.replace(/\/+$/, '');
    candidates.unshift({
      url: cleanPref,
      type: cleanPref.includes('inv') ? 'invidious' : 'piped',
      label: 'Preferred Server',
    });
  }

  const invItag = audioOnly ? '140' : targetHeight >= 720 ? '22' : '18';

  const probeCandidate = async (inst: { url: string; type: 'piped' | 'invidious'; label: string }): Promise<ResolvedStreamResult> => {
    const label = inst.type === 'invidious' ? `${inst.label} (local=true)` : inst.label;
    triedEngines.push(label);
    if (inst.type === 'invidious') {
      const localUrl = `${inst.url}/latest_version?id=${encodeURIComponent(videoId)}&itag=${invItag}&local=true`;
      const probe = await fetch(localUrl, {
        method: 'GET',
        headers: { Range: 'bytes=0-1023', 'User-Agent': 'PipeStreamAI/1.0' },
        signal: AbortSignal.timeout(3000),
      });
      const ct = (probe.headers.get('content-type') || '').toLowerCase();
      if ((probe.ok || probe.status === 206) && (ct.startsWith('video/') || ct.startsWith('audio/'))) {
        return {
          url: localUrl,
          mimeType: ct.split(';')[0],
          source: label,
          quality: audioOnly ? 'Audio M4A' : invItag === '22' ? '720p' : '360p',
        };
      }
      if (!audioOnly && invItag !== '18') {
        const local18 = `${inst.url}/latest_version?id=${encodeURIComponent(videoId)}&itag=18&local=true`;
        const probe18 = await fetch(local18, {
          method: 'GET',
          headers: { Range: 'bytes=0-1023', 'User-Agent': 'PipeStreamAI/1.0' },
          signal: AbortSignal.timeout(3000),
        });
        const ct18 = (probe18.headers.get('content-type') || '').toLowerCase();
        if ((probe18.ok || probe18.status === 206) && ct18.startsWith('video/')) {
          return {
            url: local18,
            mimeType: ct18.split(';')[0],
            source: `${inst.label} 360p (local=true)`,
            quality: '360p',
          };
        }
      }
      throw new Error('No media bytes');
    }

    const apiUrl = `${inst.url}/streams/${encodeURIComponent(videoId)}`;
    const r = await fetch(apiUrl, {
      headers: { 'User-Agent': 'PipeStreamAI/1.0', Accept: 'application/json' },
      signal: AbortSignal.timeout(3000),
    });
    if (!r.ok || !(r.headers.get('content-type') || '').includes('json')) {
      throw new Error('Non-JSON response');
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const data = (await r.json()) as any;
    if (audioOnly && Array.isArray(data.audioStreams)) {
      const valid = data.audioStreams.filter((s: { url?: string }) => Boolean(s.url));
      if (valid.length > 0) {
        valid.sort((a: { bitrate?: number }, b: { bitrate?: number }) =>
          quality === 'low' ? (a.bitrate || 0) - (b.bitrate || 0) : (b.bitrate || 0) - (a.bitrate || 0)
        );
        const chosen = valid[0];
        return {
          url: chosen.url,
          mimeType: chosen.mimeType || 'audio/mp4',
          source: inst.label,
          quality: chosen.quality,
        };
      }
    } else if (Array.isArray(data.videoStreams)) {
      const valid = data.videoStreams.filter(
        (s: { url?: string; videoOnly?: boolean }) => Boolean(s.url) && !s.videoOnly
      );
      if (valid.length > 0) {
        valid.sort(
          (a: { height?: number }, b: { height?: number }) =>
            Math.abs((a.height || 360) - targetHeight) - Math.abs((b.height || 360) - targetHeight)
        );
        const chosen = valid[0];
        return {
          url: chosen.url,
          mimeType: chosen.mimeType || 'video/mp4',
          source: inst.label,
          quality: chosen.quality,
        };
      }
    }
    throw new Error('No streams');
  };

  try {
    const winner = await Promise.any(candidates.slice(0, 12).map(probeCandidate));
    if (winner) {
      streamCache.set(cacheKey, { expiresAt: Date.now() + 5 * 60_000, result: winner });
      return { stream: winner, triedEngines, poTokenActive };
    }
  } catch {
    // All Tier 3 proxy candidates failed
  }

  return { stream: null, triedEngines, poTokenActive };
  })();

  inFlightResolutions.set(cacheKey, work);
  try {
    return await work;
  } finally {
    inFlightResolutions.delete(cacheKey);
  }
}

export async function resolveDirectStream(
  videoId: string,
  quality: string,
  audioOnly: boolean,
  preferredInstance?: string
): Promise<ResolvedStreamResult | null> {
  const { stream } = await resolveDirectStreamWithReport(videoId, quality, audioOnly, preferredInstance);
  return stream;
}
