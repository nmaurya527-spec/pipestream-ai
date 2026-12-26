import {
  ALL_SPONSOR_CATEGORIES,
  BUILTIN_ENGINE_URL,
  DEFAULT_INSTANCES,
  type ApiInstance,
  type ChannelSummary,
  type InstanceType,
  type SponsorCategory,
  type SponsorSegment,
  type VideoDetails,
  type VideoSummary,
} from '../types/pipestream';
import { isSafeDisplayUrl, normalizeInstanceUrl } from '../utils/proxyValidation';

export function buildProxyUrl(targetUrl: string): string {
  return `/api/proxy?url=${encodeURIComponent(targetUrl)}`;
}

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = 9000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return (await res.json()) as T;
  } catch (err) {
    clearTimeout(timer);
    throw err;
  }
}

export function getCandidateInstances(activeUrl: string, customUrl: string, autoFallback: boolean): ApiInstance[] {
  const list: ApiInstance[] = [];
  const pushUnique = (inst: ApiInstance) => {
    if (!list.some((existing) => existing.url === inst.url)) {
      list.push(inst);
    }
  };

  const normalizedCustom = customUrl ? normalizeInstanceUrl(customUrl) : null;
  if (normalizedCustom && activeUrl === normalizedCustom) {
    pushUnique({
      url: normalizedCustom,
      label: 'Custom Instance',
      type: normalizedCustom.includes('inv') ? 'invidious' : 'piped',
    });
  }

  const activeKnown = DEFAULT_INSTANCES.find((i) => i.url === activeUrl);
  if (activeKnown) pushUnique(activeKnown);

  if (autoFallback) {
    pushUnique(DEFAULT_INSTANCES[0]);
    if (normalizedCustom) {
      pushUnique({
        url: normalizedCustom,
        label: 'Custom Instance',
        type: normalizedCustom.includes('inv') ? 'invidious' : 'piped',
      });
    }
    for (const inst of DEFAULT_INSTANCES) {
      pushUnique(inst);
    }
  }

  return list;
}

function extractVideoIdFromPipedUrl(url: string | undefined): string {
  if (!url) return '';
  const match = url.match(/[?&]v=([a-zA-Z0-9_-]{6,})/) || url.match(/\/shorts\/([a-zA-Z0-9_-]{6,})/);
  return match ? match[1] : '';
}

function proxyImg(url: string | undefined): string {
  if (!url || !isSafeDisplayUrl(url)) return '';
  if (url.includes('ytimg.com') || url.includes('ggpht.com') || url.includes('googleusercontent.com')) {
    return `/api/image-proxy?url=${encodeURIComponent(url)}`;
  }
  return url;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function mapPipedItem(item: any): VideoSummary | null {
  if (!item || item.type === 'channel' || item.type === 'playlist') return null;
  const id = extractVideoIdFromPipedUrl(item.url);
  if (!id) return null;
  return {
    id,
    title: String(item.title || 'Untitled'),
    url: item.url,
    thumbnail: proxyImg(item.thumbnail),
    channelId: String(item.uploaderUrl || item.uploaderName || 'unknown').replace(/^\/channel\//, ''),
    channelName: String(item.uploaderName || 'Unknown channel'),
    channelAvatar: proxyImg(item.uploaderAvatar) || undefined,
    channelVerified: Boolean(item.uploaderVerified),
    duration: typeof item.duration === 'number' ? item.duration : 0,
    publishedText: item.uploadedDate || '',
    uploaded: typeof item.uploaded === 'number' ? item.uploaded : undefined,
    description: item.shortDescription || '',
    isShort: Boolean(item.isShort),
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function mapInvidiousItem(item: any, baseUrl: string): VideoSummary | null {
  if (!item || item.type === 'channel' || item.type === 'playlist' || !item.videoId) return null;
  const thumbs = Array.isArray(item.videoThumbnails) ? item.videoThumbnails : [];
  const bestThumb = thumbs.find((t: { quality?: string }) => t.quality === 'medium' || t.quality === 'high') || thumbs[0];
  let thumbUrl = bestThumb?.url || '';
  if (thumbUrl.startsWith('/')) thumbUrl = `${baseUrl}${thumbUrl}`;
  return {
    id: String(item.videoId),
    title: String(item.title || 'Untitled'),
    thumbnail: proxyImg(thumbUrl),
    channelId: String(item.authorId || item.author || 'unknown'),
    channelName: String(item.author || 'Unknown channel'),
    duration: typeof item.lengthSeconds === 'number' ? item.lengthSeconds : 0,
    publishedText: item.publishedText || '',
    uploaded: typeof item.published === 'number' ? item.published * 1000 : undefined,
    description: item.description || '',
    isShort: Boolean(item.lengthSeconds > 0 && item.lengthSeconds < 65),
  };
}

export interface FeedFetchResult {
  videos: VideoSummary[];
  channels?: ChannelSummary[];
  instanceUsed: string;
  isLive: boolean;
  error?: string;
}

export async function fetchTrendingFeed(
  activeUrl: string,
  customUrl: string,
  autoFallback: boolean
): Promise<FeedFetchResult> {
  const candidates = getCandidateInstances(activeUrl, customUrl, autoFallback);
  let lastError = 'Unable to reach video engine';

  for (const inst of candidates) {
    try {
      if (inst.type === 'builtin' || inst.url === BUILTIN_ENGINE_URL) {
        const data = await fetchJsonWithTimeout<{ videos?: VideoSummary[]; engine?: string }>('/api/trending', 12000);
        if (Array.isArray(data?.videos) && data.videos.length > 0) {
          return {
            videos: data.videos,
            instanceUsed: data.engine || 'Built-in Multi-Engine',
            isLive: true,
          };
        }
      } else if (inst.type === 'piped') {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const data = await fetchJsonWithTimeout<any[]>(buildProxyUrl(`${inst.url}/trending?region=US`), 5500);
        if (Array.isArray(data)) {
          const videos = data.map(mapPipedItem).filter((v): v is VideoSummary => v !== null);
          if (videos.length > 0) return { videos, instanceUsed: inst.url, isLive: true };
        }
      } else {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const data = await fetchJsonWithTimeout<any[]>(buildProxyUrl(`${inst.url}/api/v1/trending?region=US`), 5500);
        if (Array.isArray(data)) {
          const videos = data.map((i) => mapInvidiousItem(i, inst.url)).filter((v): v is VideoSummary => v !== null);
          if (videos.length > 0) return { videos, instanceUsed: inst.url, isLive: true };
        }
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : 'Network error';
    }
  }

  return {
    videos: [],
    instanceUsed: 'Built-in Multi-Engine',
    isLive: false,
    error: lastError,
  };
}

export async function fetchSearchSuggestions(query: string): Promise<string[]> {
  const q = query.trim();
  if (!q) return [];
  try {
    const data = await fetchJsonWithTimeout<{ suggestions?: string[] }>(
      `/api/search/suggestions?q=${encodeURIComponent(q)}`,
      3500
    );
    return Array.isArray(data.suggestions) ? data.suggestions : [];
  } catch {
    return [];
  }
}

export async function searchVideos(
  query: string,
  activeUrl: string,
  customUrl: string,
  autoFallback: boolean,
  allowShorts = true,
  filters?: { uploadDate?: string; duration?: string }
): Promise<FeedFetchResult> {
  const q = query.trim();
  if (!q) return fetchTrendingFeed(activeUrl, customUrl, autoFallback);

  const candidates = getCandidateInstances(activeUrl, customUrl, autoFallback);
  let lastError = 'Search failed';

  for (const inst of candidates) {
    try {
      if (inst.type === 'builtin' || inst.url === BUILTIN_ENGINE_URL) {
        const params = new URLSearchParams({
          q,
          allowShorts: allowShorts ? '1' : '0',
        });
        if (filters?.uploadDate && filters.uploadDate !== 'all') params.set('uploadDate', filters.uploadDate);
        if (filters?.duration && filters.duration !== 'all') params.set('duration', filters.duration);

        const data = await fetchJsonWithTimeout<{
          videos?: VideoSummary[];
          channels?: ChannelSummary[];
          engine?: string;
        }>(`/api/search?${params.toString()}`, 12000);
        if (Array.isArray(data?.videos) && data.videos.length > 0) {
          return {
            videos: data.videos,
            channels: Array.isArray(data.channels) ? data.channels : [],
            instanceUsed: data.engine || 'Built-in Multi-Engine',
            isLive: true,
          };
        }
      } else if (inst.type === 'piped') {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const data = await fetchJsonWithTimeout<{ items?: any[] }>(
          buildProxyUrl(`${inst.url}/search?q=${encodeURIComponent(q)}&filter=videos`),
          5500
        );
        const videos = (data?.items || []).map(mapPipedItem).filter((v): v is VideoSummary => v !== null);
        if (videos.length > 0) return { videos, channels: [], instanceUsed: inst.url, isLive: true };
      } else {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const data = await fetchJsonWithTimeout<any[]>(
          buildProxyUrl(`${inst.url}/api/v1/search?q=${encodeURIComponent(q)}&type=video`),
          5500
        );
        const videos = (data || []).map((i) => mapInvidiousItem(i, inst.url)).filter((v): v is VideoSummary => v !== null);
        if (videos.length > 0) return { videos, channels: [], instanceUsed: inst.url, isLive: true };
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : 'Search error';
    }
  }

  return {
    videos: [],
    channels: [],
    instanceUsed: 'Built-in Multi-Engine',
    isLive: false,
    error: lastError,
  };
}

export async function fetchChannelUploads(channelId: string): Promise<{
  videos: VideoSummary[];
  channelAvatar?: string;
  channelName?: string;
}> {
  try {
    const data = await fetchJsonWithTimeout<{
      videos?: VideoSummary[];
      channelAvatar?: string;
      channelName?: string;
    }>(`/api/channel/${encodeURIComponent(channelId)}`, 10000);
    return {
      videos: Array.isArray(data.videos) ? data.videos : [],
      channelAvatar: data.channelAvatar,
      channelName: data.channelName,
    };
  } catch {
    return { videos: [] };
  }
}

function buildDirectStreamsForInstance(videoId: string, instanceUrl: string): {
  videoStreams: VideoDetails['videoStreams'];
  audioStreams: VideoDetails['audioStreams'];
  instanceLabel: string;
} | null {
  const clean = instanceUrl.trim().replace(/\/+$/, '');
  if (!clean.startsWith('http://') && !clean.startsWith('https://')) return null;
  let host = clean;
  try {
    host = new URL(clean).hostname;
  } catch {
    return null;
  }
  const safeId = encodeURIComponent(videoId);
  // Stop hardcoding dead itag=22: use itag=18 baseline; MediaPlayer resolves live Invidious/Piped streams dynamically in-browser
  return {
    videoStreams: [
      { url: `${clean}/latest_version?id=${safeId}&itag=18&local=true`, quality: '360p (Muxed)', height: 360, mimeType: 'video/mp4', itag: 18 },
      { url: `${clean}/latest_version?id=${safeId}&itag=18&local=true`, quality: '720p Auto', height: 720, mimeType: 'video/mp4', itag: 18 },
      { url: `${clean}/latest_version?id=${safeId}&itag=18&local=true`, quality: '480p Auto', height: 480, mimeType: 'video/mp4', itag: 18 },
    ],
    audioStreams: [
      { url: `${clean}/latest_version?id=${safeId}&itag=140&local=true`, quality: '160k+ HD Audio', bitrate: 160000, mimeType: 'audio/mp4', audioOnly: true, itag: 140 },
      { url: `${clean}/latest_version?id=${safeId}&itag=18&local=true`, quality: '64k Audio (Battery)', bitrate: 64000, mimeType: 'video/mp4', audioOnly: true, itag: 18 },
    ],
    instanceLabel: `Direct Browser (${host})`,
  };
}

export async function fetchVideoDetails(
  video: VideoSummary,
  activeUrl: string,
  _customUrl: string,
  _autoFallback: boolean
): Promise<VideoDetails> {
  const directExternal = buildDirectStreamsForInstance(video.id, activeUrl);

  try {
    const det = await fetchJsonWithTimeout<VideoDetails>(
      `/api/video/${encodeURIComponent(video.id)}`,
      12000
    );
    if (det && det.title) {
      if (directExternal) {
        return {
          ...video,
          ...det,
          duration: det.duration || video.duration || 0,
          channelAvatar: det.channelAvatar || video.channelAvatar,
          videoStreams: directExternal.videoStreams,
          audioStreams: directExternal.audioStreams,
          instanceUsed: directExternal.instanceLabel,
        };
      }
      return {
        ...video,
        ...det,
        duration: det.duration || video.duration || 0,
        channelAvatar: det.channelAvatar || video.channelAvatar,
      };
    }
  } catch {
    // Graceful fallback returning basic metadata + direct/backend stream endpoints
  }

  if (directExternal) {
    return {
      ...video,
      videoStreams: directExternal.videoStreams,
      audioStreams: directExternal.audioStreams,
      captions: [],
      chapters: [],
      relatedVideos: [],
      instanceUsed: directExternal.instanceLabel,
    };
  }

  return {
    ...video,
    videoStreams: [
      { url: `/api/stream/${encodeURIComponent(video.id)}?quality=720p`, quality: '720p HD', height: 720, mimeType: 'video/mp4', itag: 22 },
      { url: `/api/stream/${encodeURIComponent(video.id)}?quality=360p`, quality: '360p (Hotspot)', height: 360, mimeType: 'video/mp4', itag: 18 },
      { url: `/api/stream/${encodeURIComponent(video.id)}?quality=480p`, quality: '480p', height: 480, mimeType: 'video/mp4' },
      { url: `/api/stream/${encodeURIComponent(video.id)}?quality=1080p`, quality: '1080p Full HD', height: 1080, mimeType: 'video/mp4' },
      { url: `/api/stream/${encodeURIComponent(video.id)}?quality=144p`, quality: '144p Data Saver', height: 144, mimeType: 'video/mp4' },
    ],
    audioStreams: [
      { url: `/api/stream/${encodeURIComponent(video.id)}?audioOnly=1&quality=high`, quality: '160k+ HD Audio', bitrate: 160000, mimeType: 'audio/mp4', audioOnly: true },
      { url: `/api/stream/${encodeURIComponent(video.id)}?audioOnly=1&quality=low`, quality: '64k Audio (Battery)', bitrate: 64000, mimeType: 'audio/mp4', audioOnly: true },
    ],
    captions: [],
    chapters: [],
    relatedVideos: [],
    instanceUsed: 'Built-in Multi-Engine',
  };
}

export async function fetchSponsorSegments(
  videoId: string,
  enabledCategories: Record<SponsorCategory, boolean>
): Promise<SponsorSegment[]> {
  const active = ALL_SPONSOR_CATEGORIES.filter((c) => enabledCategories[c]);
  if (active.length === 0) return [];
  try {
    const params = new URLSearchParams();
    params.set('videoID', videoId);
    params.set('categories', JSON.stringify(active));
    const url = `https://sponsor.ajay.app/api/skipSegments?${params.toString()}`;
    const data = await fetchJsonWithTimeout<Array<{ UUID: string; category: SponsorCategory; segment: [number, number] }>>(
      buildProxyUrl(url),
      4500
    );
    if (!Array.isArray(data)) return [];
    return data.map((s) => ({
      uuid: s.UUID,
      category: s.category,
      segment: s.segment,
    }));
  } catch {
    return [];
  }
}

export async function fetchDislikeData(
  videoId: string
): Promise<{ likes?: number; dislikes?: number; rating?: number } | null> {
  try {
    const data = await fetchJsonWithTimeout<{ likes?: number; dislikes?: number; rating?: number }>(
      buildProxyUrl(`https://returnyoutubedislikeapi.com/votes?videoId=${encodeURIComponent(videoId)}`),
      4500
    );
    if (!data) return null;
    return {
      likes: typeof data.likes === 'number' ? data.likes : undefined,
      dislikes: typeof data.dislikes === 'number' ? data.dislikes : undefined,
      rating: typeof data.rating === 'number' ? data.rating : undefined,
    };
  } catch {
    return null;
  }
}

export async function fetchDeArrowTitle(videoId: string): Promise<string | null> {
  try {
    const data = await fetchJsonWithTimeout<{ titles?: Array<{ title?: string }> }>(
      buildProxyUrl(`https://sponsor.ajay.app/api/branding?videoID=${encodeURIComponent(videoId)}`),
      4000
    );
    const best = data?.titles?.[0]?.title;
    return best ? best.replace(/^>\s*/, '').trim() : null;
  } catch {
    return null;
  }
}

export async function fetchSubtitleTranscript(captionUrl: string): Promise<string> {
  if (!captionUrl) return '';
  try {
    const res = await fetch(captionUrl);
    if (!res.ok) return '';
    const text = await res.text();
    if (text.includes('<text')) {
      const matches = Array.from(text.matchAll(/<text start="([\d.]+)"[^>]*>([\s\S]*?)<\/text>/g));
      return matches
        .slice(0, 220)
        .map((m) => {
          const sec = Math.floor(Number(m[1]));
          const mm = Math.floor(sec / 60);
          const ss = String(sec % 60).padStart(2, '0');
          const clean = m[2].replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/<[^>]+>/g, '').trim();
          return `[${mm}:${ss}] ${clean}`;
        })
        .join('\n');
    }
    const lines = text.split(/\r?\n/);
    const out: string[] = [];
    let currentTs = '';
    for (const raw of lines) {
      const line = raw.trim();
      const tsMatch = line.match(/^(\d{2}:)?(\d{2}:\d{2})[.,]\d+\s*-->/);
      if (tsMatch) {
        currentTs = tsMatch[1] && tsMatch[1] !== '00:' ? `${tsMatch[1]}${tsMatch[2]}` : tsMatch[2];
        continue;
      }
      if (!line || line === 'WEBVTT' || /^\d+$/.test(line)) continue;
      out.push(currentTs ? `[${currentTs}] ${line.replace(/<[^>]+>/g, '')}` : line.replace(/<[^>]+>/g, ''));
      currentTs = '';
      if (out.length >= 260) break;
    }
    return out.join('\n');
  } catch {
    return '';
  }
}

export async function pingInstance(
  url: string,
  type: InstanceType
): Promise<{ ok: boolean; latencyMs?: number; error?: string }> {
  try {
    const res = await fetch('/api/ping', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, type }),
    });
    return (await res.json()) as { ok: boolean; latencyMs?: number; error?: string };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Ping failed' };
  }
}
