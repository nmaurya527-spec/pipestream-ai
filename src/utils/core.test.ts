import test from 'node:test';
import assert from 'node:assert/strict';
import { filterOutShorts, isShortVideo } from './shortsFilter';
import {
  createDefaultSponsorCategories,
  findActiveSkipSegment,
  formatCompactCount,
  formatTimestamp,
  parseTimestampToSeconds,
} from './sponsorBlock';
import { cleanClickbaitTitle } from './dearrow';
import {
  createEmptyWatchProfile,
  getTopChannels,
  rankFeedVideos,
  recordWatchProgress,
} from './recommendation';
import { isPrivateHost, isSafeProxyUrl, normalizeInstanceUrl } from './proxyValidation';
import { evaluateOutgoingUrl } from './signalFirewall';
import type { SponsorSegment, VideoSummary } from '../types/pipestream';

test('shortsFilter blocks under 65s, vertical, /shorts/ URLs, and #shorts tags', () => {
  assert.equal(isShortVideo({ title: 'Quick tip', duration: 59 }), true);
  assert.equal(isShortVideo({ title: 'Almost short', duration: 64 }), true);
  assert.equal(isShortVideo({ title: 'Regular video', duration: 65 }), false);
  assert.equal(isShortVideo({ title: 'Vertical clip', duration: 120, width: 1080, height: 1920 }), true);
  assert.equal(isShortVideo({ title: 'Landscape clip', duration: 120, width: 1920, height: 1080 }), false);
  assert.equal(isShortVideo({ title: 'Clip', duration: 200, url: 'https://piped.video/shorts/abc123' }), true);
  assert.equal(isShortVideo({ title: 'Amazing hack #shorts', duration: 180 }), true);
  assert.equal(isShortVideo({ title: 'Tagged clip', duration: 180, tags: ['tech', '#ytshorts'] }), true);

  const mixed: Partial<VideoSummary>[] = [
    { id: '1', title: 'Deep dive into ARM silicon', duration: 920 },
    { id: '2', title: 'Mini tip #shorts', duration: 45 },
    { id: '3', title: 'Vertical studio vlog', duration: 95, width: 720, height: 1280 },
    { id: '4', title: 'Espresso extraction guide', duration: 540 },
  ];
  const result = filterOutShorts(mixed, true);
  assert.equal(result.allowed.length, 2);
  assert.equal(result.blockedCount, 2);
});

test('sponsorBlock defaults all 7 categories ON and finds active skip segments', () => {
  const cats = createDefaultSponsorCategories();
  const keys = Object.keys(cats);
  assert.equal(keys.length, 7);
  for (const key of keys) {
    assert.equal(cats[key as keyof typeof cats], true);
  }

  const segments: SponsorSegment[] = [
    { uuid: 's1', category: 'sponsor', segment: [30, 95] },
    { uuid: 's2', category: 'intro', segment: [0, 12] },
  ];
  const skipped = new Set<string>();
  const undone = new Set<string>();

  assert.equal(findActiveSkipSegment(5, segments, cats, skipped, undone)?.uuid, 's2');
  assert.equal(findActiveSkipSegment(45, segments, cats, skipped, undone)?.uuid, 's1');
  skipped.add('s1');
  assert.equal(findActiveSkipSegment(45, segments, cats, skipped, undone), null);

  cats.intro = false;
  assert.equal(findActiveSkipSegment(5, segments, cats, skipped, undone), null);

  assert.equal(formatTimestamp(3661), '1:01:01');
  assert.equal(formatTimestamp(125), '2:05');
  assert.equal(parseTimestampToSeconds('04:20'), 260);
  assert.equal(parseTimestampToSeconds('[1:02:03]'), 3723);
  assert.equal(formatCompactCount(1250000), '1.3M');
  assert.equal(formatCompactCount(42300), '42K');
});

test('dearrow normalizes ALL-CAPS clickbait titles while preserving acronyms', () => {
  assert.equal(
    cleanClickbaitTitle('THIS M4 CHIP IS INSANE!! (MUST WATCH)'),
    'This M4 Chip Is Insane'
  );
  assert.equal(
    cleanClickbaitTitle('CRAZY NEW TITLE', 'Actual calm review of laptop speakers'),
    'Actual calm review of laptop speakers'
  );
  assert.equal(
    cleanClickbaitTitle('WHY OLED SAVES BATTERY ON IPADOS'),
    'Why OLED Saves Battery on iPadOS'
  );
});

test('recommendation engine prioritizes subscribed and most-watched channels', () => {
  const v1: VideoSummary = {
    id: 'v1',
    title: 'Silicon Analysis',
    thumbnail: '',
    channelId: 'ch-tech',
    channelName: 'Tech Lab',
    duration: 900,
    publishedText: '1d ago',
    uploaded: Date.now() - 86400_000,
    topic: 'Hardware',
  };
  const v2: VideoSummary = {
    id: 'v2',
    title: 'Random Viral Video',
    thumbnail: '',
    channelId: 'ch-viral',
    channelName: 'Viral Co',
    duration: 700,
    publishedText: '2h ago',
    uploaded: Date.now() - 7200_000,
    topic: 'Drama',
  };
  const v3: VideoSummary = {
    id: 'v3',
    title: 'Audio Mastering',
    thumbnail: '',
    channelId: 'ch-audio',
    channelName: 'Studio Room',
    duration: 1200,
    publishedText: '3d ago',
    uploaded: Date.now() - 259200_000,
    topic: 'Audio',
  };

  let profile = createEmptyWatchProfile();
  profile.subscriptions.push({ channelId: 'ch-audio', channelName: 'Studio Room', subscribedAt: Date.now() });
  profile = recordWatchProgress(profile, v1, 400, 400);

  const top = getTopChannels(profile, 5);
  assert.equal(top[0].channelId, 'ch-tech');

  const subsOnly = rankFeedVideos([v1, v2, v3], profile, { chip: 'subscriptions' });
  assert.equal(subsOnly.length, 1);
  assert.equal(subsOnly[0].id, 'v3');

  const forYou = rankFeedVideos([v1, v2, v3], profile, { chip: 'for-you', onlyKnownSignals: true });
  assert.equal(forYou.some((v) => v.id === 'v2'), false);
  assert.equal(forYou[0].id, 'v3');

  const cont = rankFeedVideos([v1, v2, v3], profile, { chip: 'continue' });
  assert.equal(cont.length, 1);
  assert.equal(cont[0].id, 'v1');
});

test('proxyValidation blocks private IPs, metadata endpoints, and youtube.com', () => {
  assert.equal(isPrivateHost('127.0.0.1'), true);
  assert.equal(isPrivateHost('localhost'), true);
  assert.equal(isPrivateHost('169.254.169.254'), true);
  assert.equal(isPrivateHost('10.2.3.4'), true);
  assert.equal(isPrivateHost('192.168.1.5'), true);
  assert.equal(isPrivateHost('172.16.0.1'), true);
  assert.equal(isPrivateHost('pipedapi.kavin.rocks'), false);

  assert.equal(isSafeProxyUrl('https://youtube.com/watch?v=abc').safe, false);
  assert.equal(isSafeProxyUrl('https://www.youtube.com/embed/abc').safe, false);
  assert.equal(isSafeProxyUrl('http://127.0.0.1:8080/secret').safe, false);
  assert.equal(isSafeProxyUrl('file:///etc/passwd').safe, false);
  assert.equal(isSafeProxyUrl('https://pipedapi.kavin.rocks/trending').safe, true);
  assert.equal(isSafeProxyUrl('https://sponsor.ajay.app/api/skipSegments?videoID=abc').safe, true);

  assert.equal(normalizeInstanceUrl('pipedapi.kavin.rocks/'), 'https://pipedapi.kavin.rocks');
  assert.equal(normalizeInstanceUrl('http://127.0.0.1:3000'), null);
});

test('signalFirewall drops YouTube, ads, and telemetry pings while allowing raw media byte CDN and proxy hosts', () => {
  assert.equal(evaluateOutgoingUrl('https://www.youtube.com/api/stats/watchtime?ns=yt').blocked, true);
  assert.equal(evaluateOutgoingUrl('https://m.youtube.com/watch?v=abc').blocked, true);
  assert.equal(evaluateOutgoingUrl('https://youtu.be/dQw4w9WgXcQ').blocked, true);
  assert.equal(evaluateOutgoingUrl('https://www.youtube-nocookie.com/embed/abc').blocked, true);
  assert.equal(evaluateOutgoingUrl('https://youtubei.googleapis.com/youtubei/v1/player').blocked, true);
  assert.equal(evaluateOutgoingUrl('https://googleads.g.doubleclick.net/pagead/id').blocked, true);
  assert.equal(evaluateOutgoingUrl('https://proxy.example.com/ptracking?eid=123').blocked, true);
  assert.equal(evaluateOutgoingUrl('https://proxy.example.com/api/stats/qoe').blocked, true);
  assert.equal(evaluateOutgoingUrl('https://proxy.example.com/api/stats/atr').blocked, true);
  assert.equal(evaluateOutgoingUrl('https://proxy.example.com/log_event').blocked, true);
  assert.equal(evaluateOutgoingUrl('https://rr3---sn-abc.googlevideo.com/api/stats/watchtime').blocked, true);
  assert.equal(evaluateOutgoingUrl('https://rr3---sn-abc.googlevideo.com/other_endpoint').blocked, true);

  // Raw stateless media byte CDN (*.googlevideo.com/videoplayback & HLS) is ALLOWED (0 views counted)
  const rawMedia = evaluateOutgoingUrl('https://rr3---sn-abc.googlevideo.com/videoplayback?itag=18&expire=123');
  assert.equal(rawMedia.blocked, false);
  assert.equal(rawMedia.category, 'safe-raw-media');

  assert.equal(evaluateOutgoingUrl('/api/stream/abc123?quality=360p').blocked, false);
  assert.equal(evaluateOutgoingUrl('http://localhost:3000/api/image-proxy?url=https://i.ytimg.com/vi/a/hq.jpg').blocked, false);
  assert.equal(evaluateOutgoingUrl('https://invidious.nerdvpn.de/api/v1/videos/abc123').blocked, false);
  assert.equal(evaluateOutgoingUrl('https://invidious.nerdvpn.de/latest_version?id=abc&itag=18&local=true').reason, 'Whitelisted direct proxy CDN');
  assert.equal(evaluateOutgoingUrl('https://invidious.tiekoetter.com/videoplayback?itag=136&local=true').reason, 'Whitelisted direct proxy CDN');
  assert.equal(evaluateOutgoingUrl('https://api.piped.private.coffee/streams/abc').reason, 'Whitelisted direct proxy CDN');
  assert.equal(evaluateOutgoingUrl('https://pipedapi.syncpundit.io/streams/abc').reason, 'Whitelisted direct proxy CDN');
  assert.equal(evaluateOutgoingUrl('https://piped-api.garudalinux.org/streams/abc').reason, 'Whitelisted direct proxy CDN');
  assert.equal(evaluateOutgoingUrl('https://api-piped.mha.fi/streams/abc').reason, 'Whitelisted direct proxy CDN');
  assert.equal(evaluateOutgoingUrl('https://pipedproxy-fra.kavin.rocks/playlist.m3u8').reason, 'Whitelisted direct proxy CDN');
  assert.equal(evaluateOutgoingUrl('https://invidious.nerdvpn.de/latest_version?id=abc&itag=18&local=true').reason, 'Whitelisted direct proxy CDN');
  assert.equal(evaluateOutgoingUrl('https://invidious.tiekoetter.com/latest_version?id=abc&itag=18&local=true').reason, 'Whitelisted direct proxy CDN');
  assert.equal(evaluateOutgoingUrl('https://sponsor.ajay.app/api/skipSegments?videoID=abc').blocked, false);
  assert.equal(evaluateOutgoingUrl('blob:http://localhost:3000/uuid').blocked, false);
});

test('streamResolver supports PipePipe raw media CDN, tracking param stripping, Innertube player JSON, Piped HLS, and itag=18 fallback', async () => {
  const {
    PIPE_LOAD_TIMEOUT_MS,
    PIPED_API_HOSTS,
    buildItag18FallbackCandidates,
    extractCandidatesFromInnertubePlayer,
    extractCandidatesFromInvidious,
    extractCandidatesFromPiped,
    isAllowedPlayableStreamUrl,
    stripSafeTrackingParams,
  } = await import('./streamResolver');

  assert.equal(PIPE_LOAD_TIMEOUT_MS, 12000);
  assert.equal(PIPED_API_HOSTS.length, 5);
  assert.equal(isAllowedPlayableStreamUrl('https://rr1---sn.googlevideo.com/videoplayback?itag=18'), true);
  assert.equal(isAllowedPlayableStreamUrl('https://www.youtube.com/watch?v=abc'), false);
  assert.equal(isAllowedPlayableStreamUrl('https://rr1---sn.googlevideo.com/api/stats/playback'), false);

  // Strip unsigned tracking params while preserving signed sparams
  const stripped = stripSafeTrackingParams(
    'https://rr1---sn.googlevideo.com/videoplayback?itag=18&sparams=itag,rn&rn=5&rbuf=100&cpn=xyz'
  );
  assert.equal(stripped.includes('rn=5'), true); // protected by sparams
  assert.equal(stripped.includes('rbuf='), false); // stripped
  assert.equal(stripped.includes('cpn='), false); // stripped

  // Innertube ANDROID_VR/IOS player JSON extraction
  const inner = extractCandidatesFromInnertubePlayer(
    {
      streamingData: {
        hlsManifestUrl: 'https://manifest.googlevideo.com/api/manifest/hls_playlist/master.m3u8',
        formats: [
          { itag: 18, mimeType: 'video/mp4; codecs="avc1.42001E, mp4a.40.2"', qualityLabel: '360p', url: 'https://rr1---sn.googlevideo.com/videoplayback?itag=18' },
        ],
        adaptiveFormats: [
          { itag: 136, mimeType: 'video/mp4; codecs="avc1.4d401f"', qualityLabel: '720p', url: 'https://rr1---sn.googlevideo.com/videoplayback?itag=136' },
          { itag: 140, mimeType: 'audio/mp4; codecs="mp4a.40.2"', bitrate: 128000, url: 'https://rr1---sn.googlevideo.com/videoplayback?itag=140' },
        ],
      },
    },
    false,
    720,
    'IOS'
  );
  assert.equal(inner[0].source, 'innertube-hls');
  assert.equal(inner[1].source, 'innertube-muxed');
  assert.equal(inner[2].source, 'innertube-adaptive');
  assert.equal(Boolean(inner[2].audioUrl), true);

  // Invidious keeps raw googlevideo direct URLs first (bypasses verifyngo captcha)
  const invDirect = extractCandidatesFromInvidious(
    {
      formatStreams: [
        { itag: 18, type: 'video/mp4', qualityLabel: '360p', url: 'https://rr2---sn.googlevideo.com/videoplayback?itag=18' },
      ],
      adaptiveFormats: [],
    },
    'https://invidious.nerdvpn.de',
    'vid123',
    false,
    720
  );
  assert.equal(invDirect[0].isRawMediaCdn, true);
  assert.equal(invDirect[0].videoUrl, 'https://rr2---sn.googlevideo.com/videoplayback?itag=18');
  assert.equal(invDirect[1].videoUrl, 'https://invidious.nerdvpn.de/latest_version?id=vid123&itag=18&local=true');

  // Piped keeps HLS first + raw googlevideo muxed stream
  const piped = extractCandidatesFromPiped(
    {
      hls: 'https://pipedproxy-fra.kavin.rocks/api/manifest/hls_variant/master.m3u8',
      videoStreams: [
        { url: 'https://rr1---sn.googlevideo.com/videoplayback?itag=18', videoOnly: false, quality: '360p', mimeType: 'video/mp4' },
      ],
      audioStreams: [],
    },
    false,
    720,
    'pipedapi.kavin.rocks'
  );
  assert.equal(piped[0].source, 'piped-hls');
  assert.equal(piped[1].isRawMediaCdn, true);

  // Fallback uses itag=18 only (never dead hardcoded itag=22)
  const fallbacks = buildItag18FallbackCandidates('vid123', false);
  assert.equal(fallbacks.length, 4);
  assert.equal(fallbacks.some((c) => c.videoUrl.includes('itag=22')), false);
  assert.equal(fallbacks.every((c) => c.videoUrl.includes('itag=18&local=true')), true);
});

test('streamResolver strictly rejects WebM, VP9/VP09, AV1/AV01, and Opus for iPad Safari H.264/HLS compatibility', async () => {
  const {
    extractCandidatesFromInnertubePlayer,
    extractCandidatesFromInvidious,
    extractCandidatesFromPiped,
    isSafariIncompatibleCodec,
  } = await import('./streamResolver');

  assert.equal(isSafariIncompatibleCodec('video/webm; codecs="vp9"'), true);
  assert.equal(isSafariIncompatibleCodec('video/mp4; codecs="av01.0.05M.08"'), true);
  assert.equal(isSafariIncompatibleCodec('video/webm; codecs="vp09.00.31.08"'), true);
  assert.equal(isSafariIncompatibleCodec('audio/webm; codecs="opus"'), true);
  assert.equal(isSafariIncompatibleCodec('video/mp4; codecs="avc1.4d401f"'), false);
  assert.equal(isSafariIncompatibleCodec('audio/mp4; codecs="mp4a.40.2"'), false);

  // Innertube rejects av01/vp9 video and opus audio while keeping avc1 + mp4a
  const innerFiltered = extractCandidatesFromInnertubePlayer(
    {
      streamingData: {
        formats: [
          { itag: 43, mimeType: 'video/webm; codecs="vp8, vorbis"', url: 'https://rr1---sn.googlevideo.com/videoplayback?itag=43' },
        ],
        adaptiveFormats: [
          { itag: 398, mimeType: 'video/mp4; codecs="av01.0.05M.08"', qualityLabel: '720p', url: 'https://rr1---sn.googlevideo.com/videoplayback?itag=398' },
          { itag: 247, mimeType: 'video/webm; codecs="vp9"', qualityLabel: '720p', url: 'https://rr1---sn.googlevideo.com/videoplayback?itag=247' },
          { itag: 136, mimeType: 'video/mp4; codecs="avc1.4d401f"', qualityLabel: '720p', url: 'https://rr1---sn.googlevideo.com/videoplayback?itag=136' },
          { itag: 251, mimeType: 'audio/webm; codecs="opus"', bitrate: 160000, url: 'https://rr1---sn.googlevideo.com/videoplayback?itag=251' },
          { itag: 140, mimeType: 'audio/mp4; codecs="mp4a.40.2"', bitrate: 128000, url: 'https://rr1---sn.googlevideo.com/videoplayback?itag=140' },
        ],
      },
    },
    false,
    720,
    'IOS'
  );
  assert.equal(innerFiltered.length, 1);
  assert.equal(innerFiltered[0].itag, 136);
  assert.equal(innerFiltered[0].audioUrl, 'https://rr1---sn.googlevideo.com/videoplayback?itag=140');

  // Invidious rejects WebM muxed + VP9/AV1 adaptive + Opus audio
  const invFiltered = extractCandidatesFromInvidious(
    {
      formatStreams: [
        { itag: 43, type: 'video/webm; codecs="vp8.0, vorbis"', url: 'https://rr2---sn.googlevideo.com/videoplayback?itag=43' },
      ],
      adaptiveFormats: [
        { itag: 398, type: 'video/mp4; codecs="av01.0.05M.08"', qualityLabel: '720p', url: 'https://rr2---sn.googlevideo.com/videoplayback?itag=398' },
        { itag: 247, type: 'video/webm; codecs="vp09.00.31.08"', qualityLabel: '720p', url: 'https://rr2---sn.googlevideo.com/videoplayback?itag=247' },
        { itag: 251, type: 'audio/webm; codecs="opus"', bitrate: 160000, url: 'https://rr2---sn.googlevideo.com/videoplayback?itag=251' },
      ],
    },
    'https://invidious.nerdvpn.de',
    'vid999',
    false,
    720
  );
  assert.equal(invFiltered.length, 0);

  // Piped rejects WebM/VP9/AV1 & Opus audio, keeps H.264 + M4A
  const pipedFiltered = extractCandidatesFromPiped(
    {
      videoStreams: [
        { url: 'https://rr1---sn.googlevideo.com/videoplayback?itag=247', videoOnly: true, quality: '720p', mimeType: 'video/webm', codec: 'vp9' },
        { url: 'https://rr1---sn.googlevideo.com/videoplayback?itag=398', videoOnly: true, quality: '720p', mimeType: 'video/mp4', codec: 'av01.0.05M.08' },
        { url: 'https://rr1---sn.googlevideo.com/videoplayback?itag=136', videoOnly: true, quality: '720p', mimeType: 'video/mp4', codec: 'avc1.4d401f' },
      ],
      audioStreams: [
        { url: 'https://rr1---sn.googlevideo.com/videoplayback?itag=251', mimeType: 'audio/webm', format: 'WEBM', codec: 'opus', bitrate: 160000 },
        { url: 'https://rr1---sn.googlevideo.com/videoplayback?itag=140', mimeType: 'audio/mp4', format: 'M4A', codec: 'mp4a.40.2', bitrate: 128000 },
      ],
    },
    false,
    720,
    'pipedapi.kavin.rocks'
  );
  assert.equal(pipedFiltered.length, 1);
  assert.equal(pipedFiltered[0].videoUrl, 'https://rr1---sn.googlevideo.com/videoplayback?itag=136');
  assert.equal(pipedFiltered[0].audioUrl, 'https://rr1---sn.googlevideo.com/videoplayback?itag=140');
});
