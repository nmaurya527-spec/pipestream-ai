import type { VideoSummary } from '../types/pipestream';

export const MIN_NON_SHORT_DURATION_SECONDS = 65;

const SHORT_REGEX = /(?:^|\s|[^\w])#(shorts?|ytshorts|youtubeshorts)(?:\s|[^\w]|$)/i;
const SHORT_PATH_REGEX = /\/shorts\/[a-zA-Z0-9_-]+/i;

/**
 * Strictly identifies YouTube Shorts across duration, aspect ratio, URL, tags, and title.
 */
export function isShortVideo(video: Partial<VideoSummary>): boolean {
  if (video.isShort === true) return true;

  // Reject any video strictly under 65 seconds (allow 0 only if explicitly unknown live? No, strict mode filters < 65s)
  if (typeof video.duration === 'number' && video.duration > 0 && video.duration < MIN_NON_SHORT_DURATION_SECONDS) {
    return true;
  }

  // Reject explicit vertical aspect ratio (height > width)
  if (
    typeof video.width === 'number' &&
    typeof video.height === 'number' &&
    video.width > 0 &&
    video.height > 0 &&
    video.height > video.width
  ) {
    return true;
  }

  // Reject /shorts/ URLs
  if (video.url && SHORT_PATH_REGEX.test(video.url)) {
    return true;
  }

  // Reject #short / #shorts / #ytshorts tags in title or description or tags array
  if (video.title && (SHORT_REGEX.test(video.title) || /\bshorts\b/i.test(video.title) && (video.duration ?? 0) < 120)) {
    if (SHORT_REGEX.test(video.title)) return true;
  }

  if (video.description && SHORT_REGEX.test(video.description)) {
    return true;
  }

  if (Array.isArray(video.tags)) {
    for (const tag of video.tags) {
      const normalized = tag.trim().toLowerCase().replace(/^#/, '');
      if (normalized === 'short' || normalized === 'shorts' || normalized === 'ytshorts' || normalized === 'youtubeshorts') {
        return true;
      }
    }
  }

  return false;
}

export interface ShortsFilterResult<T extends Partial<VideoSummary>> {
  allowed: T[];
  blockedCount: number;
}

export function filterOutShorts<T extends Partial<VideoSummary>>(
  videos: T[],
  enabled = true
): ShortsFilterResult<T> {
  if (!enabled) {
    return { allowed: videos, blockedCount: 0 };
  }
  const allowed: T[] = [];
  let blockedCount = 0;
  for (const video of videos) {
    if (isShortVideo(video)) {
      blockedCount += 1;
    } else {
      allowed.push(video);
    }
  }
  return { allowed, blockedCount };
}
