/**
 * Pure Dec-2026 PipePipe client-side stream resolver & URL normalizer.
 * Zero DOM globals so every extraction rule is unit-testable via node:test.
 *
 * PIPEPIPE PRIVACY MODEL:
 *  - ALLOWS stateless *.googlevideo.com/videoplayback & HLS byte streams (0 views counted;
 *    views are ONLY counted by youtube.com/api/stats/watchtime & playback).
 *  - ALLOWS verified Piped/Invidious proxy CDNs.
 *  - HARD-BLOCKS youtube.com, youtu.be, youtube-nocookie.com, youtubei.googleapis.com, and ad trackers.
 */

import { evaluateOutgoingUrl, isAllowedRawMediaCdnUrl } from './signalFirewall';

export const PIPE_LOAD_TIMEOUT_MS = 25_000;

export const INVIDIOUS_API_HOSTS = [
  'https://invidious.nerdvpn.de',
  'https://invidious.tiekoetter.com',
] as const;

export const PIPED_API_HOSTS = [
  'https://pipedapi.kavin.rocks',
  'https://api.piped.private.coffee',
  'https://pipedapi.syncpundit.io',
  'https://piped-api.garudalinux.org',
  'https://api-piped.mha.fi',
] as const;

export const ITAG18_FALLBACK_HOSTS = [
  'https://invidious.nerdvpn.de',
  'https://invidious.tiekoetter.com',
] as const;

export type ResolvedStreamSource =
  | 'innertube-hls'
  | 'innertube-muxed'
  | 'innertube-adaptive'
  | 'piped-hls'
  | 'piped-muxed'
  | 'piped-adaptive'
  | 'invidious-hls'
  | 'invidious-muxed'
  | 'invidious-adaptive'
  | 'direct-itag18'
  | 'backend-stream';

export interface ResolvedStreamCandidate {
  videoUrl: string;
  audioUrl?: string;
  label: string;
  source: ResolvedStreamSource;
  isRawMediaCdn?: boolean;
  itag?: number;
  height?: number;
}

const STRIPPABLE_TRACKING_PARAMS = ['rn', 'rbuf', 'cver', 'cpn', 'alr'];

/**
 * Strip ONLY unsigned telemetry query params that are NOT listed inside `sparams`
 * (never break signed googlevideo.com/videoplayback URLs!).
 */
export function stripSafeTrackingParams(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    if (!isAllowedRawMediaCdnUrl(parsed.toString())) return rawUrl;
    const signedParams = new Set(
      (parsed.searchParams.get('sparams') || '')
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean)
    );
    for (const key of STRIPPABLE_TRACKING_PARAMS) {
      if (!signedParams.has(key.toLowerCase()) && parsed.searchParams.has(key)) {
        parsed.searchParams.delete(key);
      }
    }
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

/**
 * Allows:
 *  - Local /api/stream/ & blob: URLs
 *  - Raw stateless *.googlevideo.com/videoplayback & HLS manifests (0 views)
 *  - Verified HTTPS Piped/Invidious proxy CDNs
 * Blocks:
 *  - youtube.com, youtu.be, youtube-nocookie.com, ads, telemetry paths
 */
export function isAllowedPlayableStreamUrl(rawUrl: string): boolean {
  if (!rawUrl) return false;
  const trimmed = rawUrl.trim();
  if (trimmed.startsWith('/api/stream/') || trimmed.startsWith('blob:')) return true;
  if (trimmed.startsWith('/api/proxy?')) {
    try {
      const inner = new URL(trimmed, 'http://localhost').searchParams.get('url') || '';
      return isAllowedPlayableStreamUrl(inner);
    } catch {
      return false;
    }
  }
  const check = evaluateOutgoingUrl(trimmed, 'http://localhost:3000');
  if (check.blocked) return false;
  try {
    const u = new URL(trimmed);
    return u.protocol === 'https:';
  } catch {
    return false;
  }
}

/** Backwards-compatible alias used by MediaPlayer & tests. */
export const isStrictSafeProxyStreamUrl = isAllowedPlayableStreamUrl;

function normalizeCandidateUrl(rawUrl: string, proxyOrigin?: string): string | null {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('/') && proxyOrigin) {
    const joined = `${proxyOrigin.replace(/\/+$/, '')}${trimmed}`;
    return isAllowedPlayableStreamUrl(joined) ? joined : null;
  }
  if (!isAllowedPlayableStreamUrl(trimmed)) return null;
  return isAllowedRawMediaCdnUrl(trimmed) ? stripSafeTrackingParams(trimmed) : trimmed;
}

function parseItag(value: unknown): number | undefined {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

function parseHeight(qualityLabel: unknown, resolution: unknown, height: unknown): number {
  if (typeof height === 'number' && Number.isFinite(height) && height > 0) return height;
  const fromText = String(qualityLabel || resolution || '').match(/(\d{3,4})p/i);
  return fromText ? Number(fromText[1]) : 0;
}

function scoreMp4VideoFormat(height: number, preferHeight: number, itag?: number): number {
  const itagBonus = itag === 136 || itag === 137 || itag === 135 || itag === 134 ? 200 : 0;
  const cappedHeight = height > 0 ? Math.min(height, 1080) : 360;
  return itagBonus - Math.abs(cappedHeight - preferHeight);
}

const SAFARI_BAD_CODEC_RX = /\b(webm|vp9|vp09|vp8|vp08|av01|av1|opus|vorbis|mkv|matroska)\b/i;

/**
 * Returns true if a mimeType / codec / format / container string indicates a codec
 * or container that causes black frames or decode failure on iPad Safari.
 */
export function isSafariIncompatibleCodec(mimeOrCodec: string, container?: string): boolean {
  const combined = `${mimeOrCodec || ''} ${container || ''}`.toLowerCase();
  return SAFARI_BAD_CODEC_RX.test(combined);
}

function isSafariSafeM4aAudio(mimeOrFormat: string, itag?: number): boolean {
  const m = String(mimeOrFormat || '').toLowerCase();
  if (isSafariIncompatibleCodec(m)) return false;
  if (itag === 140 || itag === 139 || itag === 141) return true;
  if (!m) return false;
  const isMp4Audio = m.includes('audio/mp4') || m.includes('m4a') || m.includes('mp4a');
  if (!isMp4Audio) return false;
  if (m.includes('codecs=')) return m.includes('mp4a');
  return true;
}

function isSafariSafeMp4Muxed(mimeOrFormat: string, itag?: number, videoCodec?: string): boolean {
  const m = String(mimeOrFormat || '').toLowerCase();
  const vc = String(videoCodec || '').toLowerCase();
  if (isSafariIncompatibleCodec(m, vc)) return false;
  if (itag === 18 || itag === 22) return true;
  if (!m && !vc) return true; // Some Piped responses omit mimeType on legacy muxed MP4
  const isMp4 = m.includes('video/mp4') || m.includes('mp4') || m.includes('mpeg_4');
  if (!isMp4 && !vc.includes('avc1') && !vc.includes('h264')) return false;
  if (m.includes('codecs=')) return m.includes('avc1') || m.includes('h264');
  if (vc) return vc.includes('avc1') || vc.includes('h264');
  return true;
}

function isSafariSafeMp4VideoOnly(mimeOrFormat: string, itag?: number, videoCodec?: string): boolean {
  const m = String(mimeOrFormat || '').toLowerCase();
  const vc = String(videoCodec || '').toLowerCase();
  if (isSafariIncompatibleCodec(m, vc)) return false;
  if (vc && !vc.includes('avc1') && !vc.includes('h264')) return false;
  if (m.includes('codecs=')) return m.includes('avc1') || m.includes('h264');
  const isMp4 = m.includes('video/mp4') || m.includes('mp4') || m.includes('mpeg_4');
  if (isMp4) return true;
  return itag === 134 || itag === 135 || itag === 136 || itag === 137;
}

/**
 * Extract Safari-safe native HLS (.m3u8), muxed H.264 MP4 (itag=18), and synced
 * adaptive H.264 MP4 (avc1) + M4A (mp4a) from Innertube ANDROID_VR / IOS /player JSON.
 */
export function extractCandidatesFromInnertubePlayer(
  json: unknown,
  audioOnly: boolean,
  preferHeight = 720,
  hostLabel = 'innertube'
): ResolvedStreamCandidate[] {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const data = json as Record<string, any> | null;
  const streaming = data?.streamingData || data;
  if (!streaming || typeof streaming !== 'object') return [];

  const results: ResolvedStreamCandidate[] = [];
  const seen = new Set<string>();
  const pushUnique = (c: ResolvedStreamCandidate) => {
    const key = `${c.videoUrl}|${c.audioUrl || ''}`;
    if (!isAllowedPlayableStreamUrl(c.videoUrl)) return;
    if (c.audioUrl && !isAllowedPlayableStreamUrl(c.audioUrl)) return;
    if (seen.has(key)) return;
    seen.add(key);
    results.push({ ...c, isRawMediaCdn: isAllowedRawMediaCdnUrl(c.videoUrl) });
  };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const formats: any[] = Array.isArray(streaming.formats) ? streaming.formats : [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const adaptive: any[] = Array.isArray(streaming.adaptiveFormats) ? streaming.adaptiveFormats : [];

  const audios = adaptive
    .filter((f) => {
      const mime = String(f?.mimeType || '');
      return typeof f?.url === 'string' && isSafariSafeM4aAudio(mime, parseItag(f?.itag));
    })
    .sort((a, b) => Number(b?.bitrate || 0) - Number(a?.bitrate || 0));

  const bestAudioUrl = audios[0]?.url ? normalizeCandidateUrl(audios[0].url) : null;

  if (audioOnly) {
    if (bestAudioUrl) {
      pushUnique({
        videoUrl: bestAudioUrl,
        label: `Innertube Audio (${hostLabel} M4A)`,
        source: 'innertube-adaptive',
        itag: parseItag(audios[0]?.itag),
      });
    }
    return results;
  }

  // 1. Native Safari HLS (.m3u8) first
  if (typeof streaming.hlsManifestUrl === 'string') {
    const hlsUrl = normalizeCandidateUrl(streaming.hlsManifestUrl);
    if (hlsUrl) {
      pushUnique({
        videoUrl: hlsUrl,
        label: `Innertube HLS (${hostLabel})`,
        source: 'innertube-hls',
      });
    }
  }

  // 2. Muxed H.264 MP4 (itag=18 prioritized)
  const sortedMuxed = [...formats].sort((a, b) => {
    const a18 = Number(a?.itag) === 18 ? 1 : 0;
    const b18 = Number(b?.itag) === 18 ? 1 : 0;
    return b18 - a18;
  });

  for (const f of sortedMuxed) {
    const itag = parseItag(f?.itag);
    const mime = String(f?.mimeType || '');
    if (!isSafariSafeMp4Muxed(mime, itag)) continue;
    const url = normalizeCandidateUrl(f?.url);
    if (!url) continue;
    const h = parseHeight(f?.qualityLabel, f?.quality, f?.height);
    pushUnique({
      videoUrl: url,
      label: `Innertube Muxed (${hostLabel} ${h ? `${h}p` : `itag=${itag || 'mp4'}`})`,
      source: 'innertube-muxed',
      itag,
      height: h || undefined,
    });
  }

  // 3. Synced adaptive H.264 (avc1) MP4 + high-bitrate M4A (mp4a)
  if (bestAudioUrl) {
    const mp4s = adaptive
      .filter((f) => {
        if (typeof f?.url !== 'string') return false;
        return isSafariSafeMp4VideoOnly(String(f?.mimeType || ''), parseItag(f?.itag));
      })
      .map((f) => {
        const itag = parseItag(f?.itag);
        const h = parseHeight(f?.qualityLabel, f?.quality, f?.height);
        return { f, itag, h, score: scoreMp4VideoFormat(h, preferHeight, itag) };
      })
      .sort((a, b) => b.score - a.score);

    for (const item of mp4s.slice(0, 3)) {
      const videoUrl = normalizeCandidateUrl(item.f.url);
      if (!videoUrl) continue;
      pushUnique({
        videoUrl,
        audioUrl: bestAudioUrl,
        label: `Innertube Adaptive (${hostLabel} ${item.h ? `${item.h}p` : 'mp4'} + M4A)`,
        source: 'innertube-adaptive',
        itag: item.itag,
        height: item.h || undefined,
      });
    }
  }

  return results;
}

/**
 * Invidious /api/v1/videos/:id JSON:
 * Strictly Safari-safe HLS (.m3u8), muxed H.264 MP4 (itag=18), and synced H.264 (avc1) + M4A (mp4a).
 * Rejects WebM, VP9/VP09, AV1/AV01, and Opus/Vorbis to eliminate black-box rendering on iPad Safari.
 */
export function extractCandidatesFromInvidious(
  json: unknown,
  proxyOrigin: string,
  videoId: string,
  audioOnly: boolean,
  preferHeight = 720
): ResolvedStreamCandidate[] {
  const cleanOrigin = proxyOrigin.trim().replace(/\/+$/, '');
  let hostLabel = cleanOrigin;
  try {
    hostLabel = new URL(cleanOrigin).hostname;
  } catch {
    return [];
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const data = json as Record<string, any> | null;
  if (!data || typeof data !== 'object') return [];

  const formatStreams = Array.isArray(data.formatStreams) ? data.formatStreams : [];
  const adaptiveFormats = Array.isArray(data.adaptiveFormats) ? data.adaptiveFormats : [];
  const results: ResolvedStreamCandidate[] = [];
  const seen = new Set<string>();

  const pushUnique = (c: ResolvedStreamCandidate) => {
    const key = `${c.videoUrl}|${c.audioUrl || ''}`;
    if (!isAllowedPlayableStreamUrl(c.videoUrl)) return;
    if (c.audioUrl && !isAllowedPlayableStreamUrl(c.audioUrl)) return;
    if (seen.has(key)) return;
    seen.add(key);
    results.push({ ...c, isRawMediaCdn: isAllowedRawMediaCdnUrl(c.videoUrl) });
  };

  // Best M4A (mp4a) audio only — reject Opus/WebM for iPad Safari <audio>
  const m4aAudios = adaptiveFormats
    .filter((f) => isSafariSafeM4aAudio(String(f?.type || ''), parseItag(f?.itag)))
    .sort((a, b) => {
      const a140 = Number(a?.itag) === 140 ? 1 : 0;
      const b140 = Number(b?.itag) === 140 ? 1 : 0;
      if (b140 !== a140) return b140 - a140;
      return Number(b?.bitrate || 0) - Number(a?.bitrate || 0);
    });

  const bestAudioItag = parseItag(m4aAudios[0]?.itag);
  const bestAudioUrl = m4aAudios[0]?.url ? normalizeCandidateUrl(m4aAudios[0].url, cleanOrigin) : null;

  if (audioOnly) {
    if (bestAudioUrl) {
      pushUnique({
        videoUrl: bestAudioUrl,
        label: `Invidious Audio (${hostLabel} itag=${bestAudioItag || 'm4a'})`,
        source: 'invidious-adaptive',
        itag: bestAudioItag,
      });
    }
    for (const s of formatStreams) {
      const itag = parseItag(s?.itag);
      if (!isSafariSafeMp4Muxed(String(s?.type || ''), itag, String(s?.container || ''))) continue;
      const direct = normalizeCandidateUrl(s?.url, cleanOrigin);
      if (direct) {
        pushUnique({
          videoUrl: direct,
          label: `Invidious Audio (${hostLabel} itag=${itag || 'muxed'})`,
          source: 'invidious-muxed',
          itag,
        });
      }
    }
    return results;
  }

  // 1. HLS manifest URL (native on iPad Safari)
  if (typeof data.hlsUrl === 'string') {
    const hlsUrl = normalizeCandidateUrl(data.hlsUrl, cleanOrigin);
    if (hlsUrl) {
      pushUnique({
        videoUrl: hlsUrl,
        label: `Invidious HLS (${hostLabel})`,
        source: 'invidious-hls',
      });
    }
  }

  // 2. Direct muxed H.264 MP4 formatStreams[] (strictly reject WebM/VP9/AV1)
  const sortedMuxed = [...formatStreams].sort((a, b) => {
    const a18 = Number(a?.itag) === 18 ? 1 : 0;
    const b18 = Number(b?.itag) === 18 ? 1 : 0;
    if (b18 !== a18) return b18 - a18;
    const ha = parseHeight(a?.qualityLabel, a?.resolution, a?.height);
    const hb = parseHeight(b?.qualityLabel, b?.resolution, b?.height);
    return Math.abs(ha - preferHeight) - Math.abs(hb - preferHeight);
  });

  for (const s of sortedMuxed) {
    const itag = parseItag(s?.itag);
    const mime = String(s?.type || '');
    const container = String(s?.container || '');
    if (!isSafariSafeMp4Muxed(mime, itag, container)) continue;
    const directUrl = normalizeCandidateUrl(s?.url, cleanOrigin);
    if (directUrl) {
      const h = parseHeight(s?.qualityLabel, s?.resolution, s?.height);
      pushUnique({
        videoUrl: directUrl,
        label: `Invidious Muxed (${hostLabel} itag=${itag || 'mp4'})`,
        source: 'invidious-muxed',
        itag,
        height: h || undefined,
      });
    }
  }

  // 3. Adaptive HD H.264 MP4 (avc1) + synced high-bitrate M4A (mp4a)
  if (bestAudioUrl) {
    const mp4Videos = adaptiveFormats
      .filter((f) => isSafariSafeMp4VideoOnly(String(f?.type || ''), parseItag(f?.itag), String(f?.container || '')))
      .map((f) => {
        const itag = parseItag(f?.itag);
        const h = parseHeight(f?.qualityLabel, f?.resolution, f?.height);
        return { f, itag, h, score: scoreMp4VideoFormat(h, preferHeight, itag) };
      })
      .sort((a, b) => b.score - a.score);

    for (const item of mp4Videos.slice(0, 3)) {
      const videoUrl = normalizeCandidateUrl(item.f?.url, cleanOrigin);
      if (!videoUrl) continue;
      pushUnique({
        videoUrl,
        audioUrl: bestAudioUrl,
        label: `Invidious Adaptive (${hostLabel} ${item.h ? `${item.h}p` : `itag=${item.itag || 'mp4'}`} + M4A)`,
        source: 'invidious-adaptive',
        itag: item.itag,
        height: item.h || undefined,
      });
    }
  }

  // 4. Secondary backup: proxied /latest_version?itag=18&local=true (H.264 MP4)
  if (videoId && sortedMuxed.some((s) => Number(s?.itag) === 18)) {
    const proxyUrl = `${cleanOrigin}/latest_version?id=${encodeURIComponent(videoId)}&itag=18&local=true`;
    pushUnique({
      videoUrl: proxyUrl,
      label: `Invidious Proxy (${hostLabel} itag=18)`,
      source: 'direct-itag18',
      itag: 18,
    });
  }

  return results;
}

/**
 * Piped /streams/:id JSON: accepts Safari-safe HLS (.m3u8), muxed H.264 MP4, and synced
 * H.264 (avc1) + M4A (mp4a). Strictly rejects WebM, VP9/VP09, AV1/AV01, and Opus/Vorbis.
 */
export function extractCandidatesFromPiped(
  json: unknown,
  audioOnly: boolean,
  preferHeight = 720,
  hostLabel = 'piped'
): ResolvedStreamCandidate[] {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const data = json as Record<string, any> | null;
  if (!data || typeof data !== 'object') return [];

  const results: ResolvedStreamCandidate[] = [];
  const seen = new Set<string>();
  const pushUnique = (c: ResolvedStreamCandidate) => {
    const key = `${c.videoUrl}|${c.audioUrl || ''}`;
    if (!isAllowedPlayableStreamUrl(c.videoUrl)) return;
    if (c.audioUrl && !isAllowedPlayableStreamUrl(c.audioUrl)) return;
    if (seen.has(key)) return;
    seen.add(key);
    results.push({ ...c, isRawMediaCdn: isAllowedRawMediaCdnUrl(c.videoUrl) });
  };

  const audioStreams = Array.isArray(data.audioStreams) ? data.audioStreams : [];
  const videoStreams = Array.isArray(data.videoStreams) ? data.videoStreams : [];

  // Strict Safari M4A/MP4A audio only (reject Opus/WebM/Vorbis)
  const safeAudios = audioStreams
    .filter((a) => {
      const mime = `${a?.mimeType || ''} ${a?.format || ''} ${a?.codec || ''}`;
      return isSafariSafeM4aAudio(mime, parseItag(a?.itag));
    })
    .map((a) => ({ a, url: normalizeCandidateUrl(a?.url) }))
    .filter((x): x is { a: typeof x.a; url: string } => Boolean(x.url))
    .sort((x, y) => Number(y.a?.bitrate || 0) - Number(x.a?.bitrate || 0));

  if (audioOnly) {
    for (const item of safeAudios.slice(0, 2)) {
      pushUnique({
        videoUrl: item.url,
        label: `Piped Audio (${hostLabel} M4A)`,
        source: 'piped-adaptive',
      });
    }
    return results;
  }

  // 1. Native Safari HLS (.m3u8) first
  const hlsRaw = data.hls || data.hlsManifestUrl;
  if (typeof hlsRaw === 'string') {
    const hlsUrl = normalizeCandidateUrl(hlsRaw);
    if (hlsUrl) {
      pushUnique({
        videoUrl: hlsUrl,
        label: `Piped HLS (${hostLabel})`,
        source: 'piped-hls',
      });
    }
  }

  // 2. Muxed H.264 MP4 videoStreams (videoOnly === false; reject WebM/VP9/AV1)
  const muxed = videoStreams
    .filter((v) => {
      if (v?.videoOnly) return false;
      const mime = `${v?.mimeType || ''} ${v?.format || ''}`;
      return isSafariSafeMp4Muxed(mime, parseItag(v?.itag), String(v?.codec || ''));
    })
    .map((v) => ({ v, url: normalizeCandidateUrl(v?.url), h: parseHeight(v?.quality, v?.resolution, v?.height) }))
    .filter((x): x is { v: typeof x.v; url: string; h: number } => Boolean(x.url))
    .sort((a, b) => Math.abs(a.h - preferHeight) - Math.abs(b.h - preferHeight));

  for (const item of muxed.slice(0, 2)) {
    pushUnique({
      videoUrl: item.url,
      label: `Piped Muxed (${hostLabel} ${item.h ? `${item.h}p` : 'mp4'})`,
      source: 'piped-muxed',
      height: item.h || undefined,
    });
  }

  // 3. Synced adaptive H.264 MP4 (avc1) + M4A (mp4a) audio
  if (safeAudios[0]?.url) {
    const adaptive = videoStreams
      .filter((v) => {
        if (!v?.videoOnly) return false;
        const mime = `${v?.mimeType || ''} ${v?.format || ''}`;
        return isSafariSafeMp4VideoOnly(mime, parseItag(v?.itag), String(v?.codec || ''));
      })
      .map((v) => ({ v, url: normalizeCandidateUrl(v?.url), h: parseHeight(v?.quality, v?.resolution, v?.height) }))
      .filter((x): x is { v: typeof x.v; url: string; h: number } => Boolean(x.url))
      .sort((a, b) => Math.abs(a.h - preferHeight) - Math.abs(b.h - preferHeight));

    for (const item of adaptive.slice(0, 2)) {
      pushUnique({
        videoUrl: item.url,
        audioUrl: safeAudios[0].url,
        label: `Piped Adaptive (${hostLabel} ${item.h ? `${item.h}p` : 'mp4'} + M4A)`,
        source: 'piped-adaptive',
        height: item.h || undefined,
      });
    }
  }

  return results;
}

/**
 * Fallback direct itag=18 proxy probe (NEVER dead hardcoded itag=22).
 */
export function buildItag18FallbackCandidates(
  videoId: string,
  audioOnly: boolean,
  activeInstanceUrl = '',
  customInstanceUrl = ''
): ResolvedStreamCandidate[] {
  const safeId = encodeURIComponent(videoId);
  const candidates: ResolvedStreamCandidate[] = [];
  const seen = new Set<string>();

  const addHost = (baseUrl: string) => {
    const clean = baseUrl.trim().replace(/\/+$/, '');
    if (!clean.startsWith('https://')) return;
    let hostLabel = clean;
    try {
      hostLabel = new URL(clean).hostname;
    } catch {
      return;
    }
    const itags = audioOnly ? [140, 18] : [18];
    for (const itag of itags) {
      const url = `${clean}/latest_version?id=${safeId}&itag=${itag}&local=true`;
      if (!isAllowedPlayableStreamUrl(url) || seen.has(url)) continue;
      seen.add(url);
      candidates.push({
        videoUrl: url,
        label: `Direct Proxy (${hostLabel} itag=${itag})`,
        source: 'direct-itag18',
        isRawMediaCdn: false,
        itag,
      });
    }
  };

  if (customInstanceUrl && customInstanceUrl.startsWith('https://')) addHost(customInstanceUrl);
  if (activeInstanceUrl && activeInstanceUrl.startsWith('https://')) addHost(activeInstanceUrl);
  for (const host of ITAG18_FALLBACK_HOSTS) addHost(host);

  return candidates;
}

export function getInvidiousApiHostsForVideo(
  activeInstanceUrl = '',
  customInstanceUrl = ''
): string[] {
  const hosts: string[] = [];
  const push = (url: string) => {
    const clean = url.trim().replace(/\/+$/, '');
    if (!clean.startsWith('https://') || clean.includes('piped')) return;
    if (!hosts.includes(clean)) hosts.push(clean);
  };
  if (customInstanceUrl) push(customInstanceUrl);
  if (activeInstanceUrl) push(activeInstanceUrl);
  for (const h of INVIDIOUS_API_HOSTS) push(h);
  return hosts;
}

export function getPipedApiHostsForVideo(
  activeInstanceUrl = '',
  customInstanceUrl = ''
): string[] {
  const hosts: string[] = [];
  const push = (url: string) => {
    const clean = url.trim().replace(/\/+$/, '');
    if (!clean.startsWith('https://')) return;
    if (
      !clean.includes('piped') &&
      !clean.includes('private.coffee') &&
      !clean.includes('kavin.rocks') &&
      !clean.includes('syncpundit.io') &&
      !clean.includes('mha.fi') &&
      !clean.includes('garudalinux.org')
    ) {
      return;
    }
    if (!hosts.includes(clean)) hosts.push(clean);
  };
  if (customInstanceUrl) push(customInstanceUrl);
  if (activeInstanceUrl) push(activeInstanceUrl);
  for (const h of PIPED_API_HOSTS) push(h);
  return hosts;
}
