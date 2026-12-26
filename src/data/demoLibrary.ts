import type { SponsorSegment, VideoDetails, VideoSummary } from '../types/pipestream';

export const DEMO_VIDEO_SUMMARIES: VideoSummary[] = [
  {
    id: 'ps-demo-m4-silicon',
    title: 'WHY THIS NEW SILICON CHIP CHANGES LAPTOP BATTERY LIFE!! (MUST WATCH)',
    cleanTitle: 'Inside modern ARM silicon efficiency and laptop battery architecture',
    thumbnail: '/src/assets/images/thumb_tech_chip_1798267008190.jpg',
    channelId: 'ch-silicon-lab',
    channelName: 'Silicon Lab',
    channelVerified: true,
    duration: 842,
    publishedText: '2 days ago',
    uploaded: Date.now() - 2 * 86400_000,
    topic: 'Hardware',
    description:
      'A calm, measurement-first breakdown of how unified memory, efficiency cores, and OLED dark-mode power gating stretch real-world video playback past 18 hours without throttling.',
    likes: 18400,
    dislikes: 312,
    isDemo: true,
  },
  {
    id: 'ps-demo-audio-mastering',
    title: 'ANALOG vs DIGITAL Mastering: Blind Test in a Real Studio',
    cleanTitle: 'Analog vs digital mastering: blind listening test in a mastering room',
    thumbnail: '/src/assets/images/thumb_audio_studio_1798267006083.jpg',
    channelId: 'ch-sound-bench',
    channelName: 'Sound Bench',
    channelVerified: true,
    duration: 1126,
    publishedText: '4 days ago',
    uploaded: Date.now() - 4 * 86400_000,
    topic: 'Audio',
    description:
      'We level-match three mixes through modular analog tape saturation and clean digital limiters to hear where headroom, warmth, and transient punch actually diverge.',
    likes: 24900,
    dislikes: 410,
    isDemo: true,
  },
  {
    id: 'ps-demo-orbital-optics',
    title: 'How Deep-Space Telescopes Keep Mirrors Aligned to Nanometers',
    cleanTitle: 'How orbital telescopes keep segmented mirrors aligned to nanometers',
    thumbnail: '/src/assets/images/thumb_space_telescope_1798267006333.jpg',
    channelId: 'ch-orbital-notes',
    channelName: 'Orbital Notes',
    channelVerified: true,
    duration: 1455,
    publishedText: '1 week ago',
    uploaded: Date.now() - 7 * 86400_000,
    topic: 'Science',
    description:
      'From thermal sunshields to cryogenic hexapod actuators, this explainer walks through how orbital observatories lock onto faint infrared targets millions of kilometers away.',
    likes: 41200,
    dislikes: 580,
    isDemo: true,
  },
  {
    id: 'ps-demo-espresso-dial',
    title: 'THE ONLY Espresso Extraction Guide You Need!!',
    cleanTitle: 'Practical espresso extraction: grind size, temperature, and flow profiling',
    thumbnail: '/src/assets/images/thumb_espresso_craft_1798267006166.jpg',
    channelId: 'ch-roast-theory',
    channelName: 'Roast Theory',
    channelVerified: false,
    duration: 698,
    publishedText: '5 days ago',
    uploaded: Date.now() - 5 * 86400_000,
    topic: 'Craft',
    description:
      'Dialing in light-roast espresso without wasting half a bag: diagnosing channeling, tuning yield ratios, and balancing texture in flat whites and lattes.',
    likes: 12650,
    dislikes: 245,
    isDemo: true,
  },
  {
    id: 'ps-demo-alpine-dusk',
    title: 'Three Days Solo Above the Cloud Line — Lightweight Pack Breakdown',
    cleanTitle: 'Three days hiking an alpine ridge trail with a 6 kg pack',
    thumbnail: '/src/assets/images/thumb_mountain_trail_1798267007851.jpg',
    channelId: 'ch-quiet-trails',
    channelName: 'Quiet Trails',
    channelVerified: true,
    duration: 1280,
    publishedText: '1 week ago',
    uploaded: Date.now() - 8 * 86400_000,
    topic: 'Outdoors',
    description:
      'Field notes from a late-autumn ridge traverse covering wind layers, offline topo maps, low-battery phone navigation, and filming clean natural audio at dusk.',
    likes: 29800,
    dislikes: 340,
    isDemo: true,
  },
  {
    id: 'ps-demo-ipad-desk',
    title: 'MY OLED iPad Pro Minimalist Desk Setup (NO CLUTTER)',
    cleanTitle: 'OLED iPad Pro desk setup for long reading and audio-only listening',
    thumbnail: '/src/assets/images/thumb_minimal_desk_1798267002955.jpg',
    channelId: 'ch-silicon-lab',
    channelName: 'Silicon Lab',
    channelVerified: true,
    duration: 764,
    publishedText: '6 days ago',
    uploaded: Date.now() - 6 * 86400_000,
    topic: 'Hardware',
    description:
      'How I tuned an OLED iPad Pro as a calm, battery-first media and writing station with pure black themes, hardware media keys, and background audio workflows.',
    likes: 15100,
    dislikes: 290,
    isDemo: true,
  },
  // Deliberate Shorts entries included to verify the strict No-Shorts filter removes them across feeds
  {
    id: 'ps-demo-short-1',
    title: '30 second cable trick #shorts',
    thumbnail: '/src/assets/images/thumb_minimal_desk_1798267002955.jpg',
    channelId: 'ch-silicon-lab',
    channelName: 'Silicon Lab',
    duration: 38,
    publishedText: '1 day ago',
    uploaded: Date.now() - 86400_000,
    width: 1080,
    height: 1920,
    tags: ['shorts'],
    isDemo: true,
  },
  {
    id: 'ps-demo-short-2',
    title: 'Quick latte pour vertical reel',
    url: '/shorts/demo2',
    thumbnail: '/src/assets/images/thumb_espresso_craft_1798267006166.jpg',
    channelId: 'ch-roast-theory',
    channelName: 'Roast Theory',
    duration: 72,
    publishedText: '1 day ago',
    uploaded: Date.now() - 86400_000,
    width: 720,
    height: 1280,
    isDemo: true,
  },
];

export const DEMO_SPONSOR_SEGMENTS: Record<string, SponsorSegment[]> = {
  'ps-demo-m4-silicon': [
    { uuid: 'demo-s1', category: 'intro', segment: [0, 11] },
    { uuid: 'demo-s2', category: 'sponsor', segment: [92, 165] },
    { uuid: 'demo-s3', category: 'selfpromo', segment: [480, 520] },
    { uuid: 'demo-s4', category: 'outro', segment: [795, 842] },
  ],
  'ps-demo-audio-mastering': [
    { uuid: 'demo-a1', category: 'intro', segment: [0, 14] },
    { uuid: 'demo-a2', category: 'sponsor', segment: [210, 275] },
    { uuid: 'demo-a3', category: 'interaction', segment: [680, 705] },
    { uuid: 'demo-a4', category: 'outro', segment: [1085, 1126] },
  ],
  'ps-demo-orbital-optics': [
    { uuid: 'demo-o1', category: 'preview', segment: [0, 22] },
    { uuid: 'demo-o2', category: 'sponsor', segment: [340, 415] },
    { uuid: 'demo-o3', category: 'outro', segment: [1400, 1455] },
  ],
  'ps-demo-espresso-dial': [
    { uuid: 'demo-e1', category: 'sponsor', segment: [75, 130] },
    { uuid: 'demo-e2', category: 'interaction', segment: [510, 535] },
  ],
  'ps-demo-alpine-dusk': [
    { uuid: 'demo-t1', category: 'intro', segment: [0, 18] },
    { uuid: 'demo-t2', category: 'music_offtopic', segment: [620, 670] },
    { uuid: 'demo-t3', category: 'outro', segment: [1230, 1280] },
  ],
  'ps-demo-ipad-desk': [
    { uuid: 'demo-i1', category: 'sponsor', segment: [110, 175] },
    { uuid: 'demo-i2', category: 'selfpromo', segment: [540, 580] },
  ],
};

const DEMO_METADATA_DETAILS: Record<
  string,
  Pick<VideoDetails, 'chapters' | 'transcript'>
> = {
  'ps-demo-m4-silicon': {
    chapters: [
      { title: 'Opening benchmark overview', start: 0 },
      { title: 'Efficiency core power curves', start: 165 },
      { title: 'Unified memory bandwidth vs heat', start: 330 },
      { title: 'OLED dark pixel power measurements', start: 520 },
      { title: 'Hardware media decoding vs audio-only', start: 660 },
      { title: 'Practical battery verdict', start: 760 },
    ],
    transcript: `[00:12] Most laptop battery claims only test dim looping video. Today we measured real-world browser streaming, decoding, and OLED screen draw with a hardware power meter.
[02:45] Efficiency cores handle background JavaScript, audio buffering, and UI compositing under 1.2 watts. Turning off continuous blur and WebGL loops saves another 18 percent idle GPU draw.
[05:30] Unified memory eliminates PCIe copying between CPU and GPU, keeping sustained frame pacing smooth while chassis temperatures stay near ambient.
[08:40] On an OLED display, switching from a bright gray interface to pure dark #07090E cuts panel draw by nearly 40 percent at indoor brightness.
[11:00] Switching a lecture or podcast to audio-only mode shuts off the video decode block completely, stretching playback past 30 hours on a single charge.
[12:40] Final takeaway: efficiency is a stack—silicon, codec selection, pure dark UI, and skipping background bloat all add up.`,
  },
  'ps-demo-audio-mastering': {
    chapters: [
      { title: 'Room calibration & level matching', start: 0 },
      { title: 'Tape saturation blind test A/B', start: 275 },
      { title: 'Digital true-peak limiting', start: 520 },
      { title: 'Sub-bass headroom comparison', start: 740 },
      { title: 'Which chain won?', start: 940 },
    ],
    transcript: `[00:15] Every mastering debate falls apart if tracks are not loudness-matched within 0.1 dB. We calibrated both analog and digital chains before listening.
[04:35] On acoustic drums, mild transformer saturation softens harsh snare spikes without muting the initial attack.
[08:40] Clean digital limiting wins on dense modern electronics where transparent stereo imaging and sub-bass tightness matter most.
[12:20] Above 10 kHz, listeners consistently preferred whichever chain avoided over-compression rather than caring whether it used tubes or plugins.
[15:40] Verdict: pick analog for subtle harmonic glue, digital for precision and repeatability.`,
  },
  'ps-demo-orbital-optics': {
    chapters: [
      { title: 'Why infrared needs deep cold', start: 0 },
      { title: 'Sunshield thermal layers', start: 415 },
      { title: 'Nanometer actuator control', start: 780 },
      { title: 'Downlink bandwidth & data compression', start: 1120 },
    ],
    transcript: `[00:25] Faint galaxies stretched by cosmic expansion glow mainly in infrared, so the telescope itself must stay colder than 50 Kelvin.
[06:55] Five thin Kapton membranes reflect solar radiation until the shaded side drops more than 300 degrees cooler than the sunlit side.
[13:00] Behind each gold-coated beryllium mirror segment sit six hexapod actuators adjusting position in steps smaller than a fraction of a virus width.
[18:40] Raw sensor data is compressed losslessly onboard and scheduled over deep-space radio windows twice per day.`,
  },
  'ps-demo-espresso-dial': {
    chapters: [
      { title: 'Why ratio beats guesswork', start: 0 },
      { title: 'Grind adjustments for light roasts', start: 130 },
      { title: 'Spotting and fixing channeling', start: 320 },
      { title: 'Steaming silky microfoam', start: 535 },
    ],
    transcript: `[00:05] Lock in a consistent 18g dose and weigh your liquid output. A 1:2.2 ratio usually balances acidity and sweetness on modern light roasts.
[02:10] If the shot tastes sour and finishes under 22 seconds, tighten the grind by one notch before touching temperature.
[05:20] Watch for pale streaks appearing too fast—uneven puck prep causes channeling and bitter dryness at the same time.
[08:55] Keep the steam tip just below the surface for 4 seconds to stretch air, then submerge to spin a smooth glossy vortex.`,
  },
  'ps-demo-alpine-dusk': {
    chapters: [
      { title: 'Trailhead & weather window', start: 0 },
      { title: '6 kg pack layout', start: 240 },
      { title: 'Offline maps & battery habits', start: 670 },
      { title: 'Sunset ridge camp', start: 980 },
    ],
    transcript: `[00:20] Autumn ridges shift fast after 4 PM. Starting early with clear dry layers kept total pack weight at 6.1 kilograms including water.
[04:00] Insulation stays tucked dry inside a liner bag while a breathable wind shell stays on top for exposed saddles.
[11:10] Airplane mode plus cached topo tiles used only 11 percent battery across a full ten-hour hiking day.
[16:20] Setting up camp in the lee of a limestone outcrop kept the tent silent through 45 km/h gusts overnight.`,
  },
  'ps-demo-ipad-desk': {
    chapters: [
      { title: 'Why OLED dark mode matters', start: 0 },
      { title: 'Touch ergonomics & keyboard flow', start: 175 },
      { title: 'Audio-only listening workflow', start: 360 },
      { title: 'Home screen PWA fullscreen mode', start: 580 },
    ],
    transcript: `[00:08] Tablets shine for focused reading and media when you remove browser chrome and keep backgrounds true dark.
[02:55] Angling the stand slightly lower reduces shoulder reach for tap-to-seek gestures and quick chapter jumps.
[06:00] When studying or cleaning, switching to audio-only mode keeps MediaSession controls on the lock screen with almost zero power draw.
[09:40] Adding the web app to the iPad Home Screen removes Safari toolbars for distraction-free playback.`,
  },
};

export function getDemoVideoDetails(video: VideoSummary): VideoDetails {
  const extra = DEMO_METADATA_DETAILS[video.id] ?? {
    chapters: [
      { title: 'Overview', start: 0 },
      { title: 'Core walkthrough', start: Math.floor(video.duration * 0.25) },
      { title: 'Deep dive & notes', start: Math.floor(video.duration * 0.6) },
      { title: 'Summary', start: Math.floor(video.duration * 0.85) },
    ],
    transcript: `[00:00] ${video.title}\n[01:15] ${video.description || 'Sample playback mode active.'}`,
  };

  const related = DEMO_VIDEO_SUMMARIES.filter((v) => v.id !== video.id);

  return {
    ...video,
    videoStreams: [
      { url: '', quality: '144p Data Saver', height: 144, mimeType: 'video/mp4', codec: 'avc1' },
      { url: '', quality: '360p', height: 360, mimeType: 'video/mp4', codec: 'avc1' },
      { url: '', quality: '720p HD', height: 720, mimeType: 'video/mp4', codec: 'avc1' },
      { url: '', quality: '1080p Full HD', height: 1080, mimeType: 'video/mp4', codec: 'avc1' },
    ],
    audioStreams: [
      { url: '', quality: '64k Opus (Battery)', bitrate: 64000, mimeType: 'audio/webm', audioOnly: true },
      { url: '', quality: '128k M4A', bitrate: 128000, mimeType: 'audio/mp4', audioOnly: true },
    ],
    captions: [
      { url: '', name: 'English (Built-in)', code: 'en' },
    ],
    chapters: extra.chapters,
    transcript: extra.transcript,
    relatedVideos: related,
    rating: video.likes && video.dislikes
      ? (video.likes / (video.likes + video.dislikes)) * 5
      : 4.8,
    instanceUsed: 'Local Preview Deck (Live API Fallback)',
  };
}
