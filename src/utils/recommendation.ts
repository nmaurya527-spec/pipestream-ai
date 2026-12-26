import type { VideoSummary, WatchProfile } from '../types/pipestream.ts';

export function createEmptyWatchProfile(): WatchProfile {
  return {
    history: [],
    subscriptions: [],
    subscriptionGroups: ['Gaming', 'Music', 'Study', 'Tech'],
    likedVideoIds: [],
    likedVideos: [],
    dislikedVideoIds: [],
    blockedChannelIds: [],
    blockedTopics: [],
    watchLater: [],
    playlists: [],
    channels: {},
  };
}

export function extractVideoTopics(video: Pick<VideoSummary, 'title' | 'topic' | 'tags'>): string[] {
  const topics = new Set<string>();
  if (video.topic) topics.add(video.topic.toLowerCase());
  for (const tag of video.tags || []) {
    if (tag.trim()) topics.add(tag.trim().toLowerCase());
  }
  const titleWords = video.title
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !STOP_WORDS.has(w));
  for (const w of titleWords.slice(0, 4)) topics.add(w);
  return Array.from(topics);
}

const STOP_WORDS = new Set([
  'with', 'from', 'that', 'this', 'your', 'about', 'into', 'over', 'what',
  'when', 'will', 'have', 'here', 'make', 'more', 'most', 'only', 'some',
  'very', 'just', 'like', 'video', 'official', 'full', 'best', 'real', 'part',
  'gameplay', 'episode', 'live',
]);

export function recordWatchProgress(
  profile: WatchProfile,
  video: VideoSummary,
  progressSeconds: number,
  addedWatchSeconds: number
): WatchProfile {
  const now = Date.now();
  const duration = Math.max(video.duration || 0, progressSeconds);
  const completed = duration > 0 && progressSeconds / duration >= 0.92;

  const existingIdx = profile.history.findIndex((h) => h.video.id === video.id);
  const nextHistory = [...profile.history];
  if (existingIdx >= 0) {
    nextHistory.splice(existingIdx, 1);
  }
  nextHistory.unshift({
    video,
    progressSeconds,
    durationSeconds: duration,
    lastWatchedAt: now,
    completed,
  });

  const prevChannel = profile.channels[video.channelId] || {
    channelId: video.channelId,
    channelName: video.channelName,
    avatar: video.channelAvatar,
    watchSeconds: 0,
    watchCount: 0,
    likes: 0,
    dislikes: 0,
    lastWatchedAt: now,
    topics: [],
  };

  const mergedTopics = Array.from(
    new Set([...prevChannel.topics, ...extractVideoTopics(video)])
  ).slice(0, 20);

  return {
    ...profile,
    history: nextHistory.slice(0, 120),
    channels: {
      ...profile.channels,
      [video.channelId]: {
        ...prevChannel,
        channelName: video.channelName || prevChannel.channelName,
        avatar: video.channelAvatar || prevChannel.avatar,
        watchSeconds: prevChannel.watchSeconds + Math.max(0, addedWatchSeconds),
        watchCount: existingIdx >= 0 ? prevChannel.watchCount : prevChannel.watchCount + 1,
        lastWatchedAt: now,
        topics: mergedTopics,
      },
    },
  };
}

export function getTopChannels(
  profile: WatchProfile,
  limit = 5
): Array<{ channelId: string; channelName: string; avatar?: string; score: number }> {
  const subSet = new Set(profile.subscriptions.map((s) => s.channelId));
  const blockedSet = new Set(profile.blockedChannelIds || []);
  const entries = new Map<string, { channelId: string; channelName: string; avatar?: string; score: number }>();

  for (const ch of Object.values(profile.channels)) {
    if (blockedSet.has(ch.channelId)) continue;
    const score =
      ch.watchSeconds * 1.0 +
      ch.watchCount * 100 +
      ch.likes * 120 -
      (ch.dislikes || 0) * 180 +
      (subSet.has(ch.channelId) ? 450 : 0);
    if (score > 0) {
      entries.set(ch.channelId, {
        channelId: ch.channelId,
        channelName: ch.channelName,
        avatar: ch.avatar,
        score,
      });
    }
  }

  for (const sub of profile.subscriptions) {
    if (blockedSet.has(sub.channelId)) continue;
    if (!entries.has(sub.channelId)) {
      entries.set(sub.channelId, {
        channelId: sub.channelId,
        channelName: sub.channelName,
        avatar: sub.avatar,
        score: 450,
      });
    }
  }

  return Array.from(entries.values())
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

export function scoreVideoForProfile(video: VideoSummary, profile: WatchProfile): number {
  const blockedChannels = new Set(profile.blockedChannelIds || []);
  const blockedTopics = new Set((profile.blockedTopics || []).map((t) => t.toLowerCase()));

  if (blockedChannels.has(video.channelId)) return -10000;
  if (profile.dislikedVideoIds.includes(video.id)) return -5000;

  let score = 0;
  const subSet = new Set(profile.subscriptions.map((s) => s.channelId));
  if (subSet.has(video.channelId)) score += 1000;

  const chStats = profile.channels[video.channelId];
  if (chStats) {
    score += Math.min(600, chStats.watchSeconds / 10);
    score += chStats.watchCount * 80;
    score += chStats.likes * 150;
    score -= (chStats.dislikes || 0) * 400;
  }

  // Topic affinity & dislike suppression
  const videoTopics = extractVideoTopics(video);
  for (const t of videoTopics) {
    if (blockedTopics.has(t)) score -= 600;
  }

  const affinityTopics = new Set<string>();
  for (const ch of Object.values(profile.channels)) {
    if ((ch.watchSeconds > 60 || ch.likes > 0) && !blockedChannels.has(ch.channelId)) {
      for (const t of ch.topics) affinityTopics.add(t);
    }
  }
  for (const t of videoTopics) {
    if (affinityTopics.has(t)) score += 45;
  }

  if (profile.likedVideoIds.includes(video.id)) score += 90;

  const hasSignal = score > 0;
  if (hasSignal && video.uploaded) {
    const ageDays = Math.max(0, (Date.now() - video.uploaded) / 86_400_000);
    score += Math.max(0, 60 - ageDays * 2);
  }

  return score;
}

export function rankFeedVideos(
  videos: VideoSummary[],
  profile: WatchProfile,
  options: {
    chip: 'for-you' | 'subscriptions' | 'continue' | `channel:${string}`;
    onlyKnownSignals?: boolean;
  }
): VideoSummary[] {
  const { chip, onlyKnownSignals = false } = options;
  const blockedSet = new Set(profile.blockedChannelIds || []);

  if (chip === 'subscriptions') {
    const subSet = new Set(profile.subscriptions.map((s) => s.channelId));
    return videos
      .filter((v) => subSet.has(v.channelId) && !blockedSet.has(v.channelId))
      .sort((a, b) => (b.uploaded || 0) - (a.uploaded || 0));
  }

  if (chip === 'continue') {
    return profile.history
      .filter((h) => !h.completed && h.progressSeconds > 5 && !blockedSet.has(h.video.channelId))
      .sort((a, b) => b.lastWatchedAt - a.lastWatchedAt)
      .map((h) => h.video);
  }

  if (chip.startsWith('channel:')) {
    const targetId = chip.slice('channel:'.length);
    return videos
      .filter((v) => v.channelId === targetId)
      .sort((a, b) => (b.uploaded || 0) - (a.uploaded || 0));
  }

  // Filter out explicitly blocked/disliked channels immediately from For You
  const nonBlocked = videos.filter((v) => !blockedSet.has(v.channelId));

  const hasAnySignal =
    profile.subscriptions.length > 0 ||
    profile.history.length > 0 ||
    profile.likedVideoIds.length > 0;

  const scored = nonBlocked.map((video) => ({
    video,
    score: scoreVideoForProfile(video, profile),
  }));

  if (onlyKnownSignals && hasAnySignal) {
    const matching = scored
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score)
      .map((item) => item.video);
    if (matching.length > 0) return matching;
  }

  return scored
    .filter((item) => item.score > -1000)
    .sort((a, b) => b.score - a.score)
    .map((item) => item.video);
}
