import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bookmark,
  Check,
  Clock,
  Download,
  EyeOff,
  Headphones,
  ListMusic,
  Loader2,
  Minimize2,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import type {
  AiMessage,
  AppSettings,
  SponsorSegment,
  VideoDetails,
  VideoSummary,
  WatchProfile,
} from '../types/pipestream';
import {
  fetchDeArrowTitle,
  fetchDislikeData,
  fetchSponsorSegments,
  fetchSubtitleTranscript,
  fetchVideoDetails,
} from '../services/pipedApi';
import { idbSaveOfflineMedia } from '../services/indexedDb';
import { cleanClickbaitTitle } from '../utils/dearrow';
import { filterOutShorts } from '../utils/shortsFilter';
import { CATEGORY_META, formatCompactCount, formatTimestamp } from '../utils/sponsorBlock';
import { MediaPlayer, type MediaPlayerHandle } from './MediaPlayer';
import { AiCopilotPanel } from './AiCopilotPanel';
import { VideoCard } from './VideoCard';
import { ChannelAvatar } from './ChannelAvatar';
import { RichDescription } from './RichDescription';

export interface WatchViewHandle {
  play: () => void;
  pause: () => void;
  togglePlay: () => void;
  seekTo: (seconds: number) => void;
  seekRelative: (deltaSeconds: number) => void;
  setSpeed: (rate: number) => void;
  setQuality: (quality: string) => void;
  setAudioOnly: (enabled: boolean) => void;
  setSleepTimer: (minutes: number | null) => void;
  triggerAiSummary: (language?: 'english' | 'hinglish') => void;
  triggerAiTimestamps: (language?: 'english' | 'hinglish') => void;
  getPlayerState: () => { playing: boolean; currentTime: number; duration: number; audioOnly: boolean };
}

interface WatchViewProps {
  video: VideoSummary;
  settings: AppSettings;
  profile: WatchProfile;
  allPoolVideos: VideoSummary[];
  isHotspotSlow?: boolean;
  onBack: () => void;
  onMinimize?: () => void;
  onSelectVideo: (video: VideoSummary) => void;
  onProgress: (video: VideoSummary, progressSeconds: number, addedWatchSeconds: number) => void;
  onToggleSubscribe: (video: VideoSummary) => void;
  onToggleLike: (video: VideoSummary, like: boolean) => void;
  onToggleWatchLater: (video: VideoSummary) => void;
  onNotInterested?: (video: VideoSummary) => void;
  onAddToPlaylist: (playlistId: string, video: VideoSummary) => void;
  onCreatePlaylistAndAdd: (name: string, video: VideoSummary) => void;
  onUpdateSettings: (next: AppSettings) => void;
  onShortsBlocked: (count: number) => void;
  onNext?: () => void;
  onPrev?: () => void;
  onPlayStateChange?: (playing: boolean) => void;
  onOfflineSaved?: () => void;
}

export const WatchView = forwardRef<WatchViewHandle, WatchViewProps>(function WatchView({
  video,
  settings,
  profile,
  allPoolVideos,
  isHotspotSlow = false,
  onBack,
  onMinimize,
  onSelectVideo,
  onProgress,
  onToggleSubscribe,
  onToggleLike,
  onToggleWatchLater,
  onNotInterested,
  onAddToPlaylist,
  onCreatePlaylistAndAdd,
  onUpdateSettings,
  onShortsBlocked,
  onNext,
  onPrev,
  onPlayStateChange,
  onOfflineSaved,
}, ref) {
  const playerRef = useRef<MediaPlayerHandle>(null);
  const swipeStartY = useRef<number | null>(null);
  const [aiAutoTrigger, setAiAutoTrigger] = useState<{ mode: 'summary' | 'timestamps'; token: number } | null>(null);

  const [details, setDetails] = useState<VideoDetails>({
    ...video,
    videoStreams: [],
    audioStreams: [],
    captions: [],
    chapters: [],
    relatedVideos: [],
  });
  const [loading, setLoading] = useState(true);
  const [sponsorSegments, setSponsorSegments] = useState<SponsorSegment[]>([]);
  const [rydStats, setRydStats] = useState<{ likes?: number; dislikes?: number } | null>(null);
  const [deArrowTitle, setDeArrowTitle] = useState<string | null>(null);
  const [audioOnly, setAudioOnly] = useState(settings.preferAudioOnly);
  const [aiOpen, setAiOpen] = useState(true);
  const [sideTab, setSideTab] = useState<'ai' | 'upnext' | 'chapters'>('ai');
  const [descExpanded, setDescExpanded] = useState(true);
  const [playlistMenuOpen, setPlaylistMenuOpen] = useState(false);
  const [offlineMenuOpen, setOfflineMenuOpen] = useState(false);
  const [offlineSaving, setOfflineSaving] = useState(false);
  const [offlineStatus, setOfflineStatus] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [newPlName, setNewPlName] = useState('');
  const [aiMessagesByVideo, setAiMessagesByVideo] = useState<Record<string, AiMessage[]>>({});

  const initialProgress =
    profile.history.find((h) => h.video.id === video.id && !h.completed)?.progressSeconds || 0;

  // Fetch video details, SponsorBlock segments, Return YouTube Dislike, and DeArrow
  useEffect(() => {
    let active = true;
    setLoading(true);
    setRydStats(null);
    setDeArrowTitle(null);
    setSponsorSegments([]);
    setPlaylistMenuOpen(false);
    setOfflineMenuOpen(false);
    setOfflineStatus(null);
    setDescExpanded(true);

    (async () => {
      const [det, segs, ryd, da] = await Promise.all([
        fetchVideoDetails(
          video,
          settings.activeInstanceUrl,
          settings.customInstanceUrl,
          settings.autoFallback
        ),
        settings.sponsorBlockEnabled
          ? fetchSponsorSegments(video.id, settings.sponsorCategories)
          : Promise.resolve([]),
        settings.returnDislikesEnabled ? fetchDislikeData(video.id) : Promise.resolve(null),
        settings.deArrowEnabled ? fetchDeArrowTitle(video.id) : Promise.resolve(null),
      ]);

      if (!active) return;

      // Attempt caption transcript fetch if not already loaded
      let transcript = det.transcript || '';
      if (!transcript && det.captions.length > 0) {
        const enCap =
          det.captions.find((c) => c.code.toLowerCase().startsWith('en') && c.url) ||
          det.captions.find((c) => Boolean(c.url));
        if (enCap?.url) {
          transcript = await fetchSubtitleTranscript(enCap.url);
        }
      }

      if (!active) return;
      setDetails({ ...det, transcript });
      setSponsorSegments(segs);
      setRydStats(ryd);
      setDeArrowTitle(da);
      setLoading(false);
    })();

    return () => {
      active = false;
    };
  }, [
    video.id,
    settings.activeInstanceUrl,
    settings.customInstanceUrl,
    settings.autoFallback,
    settings.sponsorBlockEnabled,
    settings.sponsorCategories,
    settings.returnDislikesEnabled,
    settings.deArrowEnabled,
  ]);

  const rawTitle = details.title || video.title;
  const shownTitle = settings.deArrowEnabled
    ? cleanClickbaitTitle(rawTitle, deArrowTitle || details.cleanTitle || video.cleanTitle)
    : rawTitle;
  const isDeArrowModified = settings.deArrowEnabled && shownTitle !== rawTitle;

  const isSubscribed = profile.subscriptions.some((s) => s.channelId === details.channelId);
  const isLiked = profile.likedVideoIds.includes(video.id);
  const isDisliked = profile.dislikedVideoIds.includes(video.id);
  const isInWatchLater = profile.watchLater.some((v) => v.id === video.id);

  const likesCount = (rydStats?.likes ?? details.likes ?? video.likes ?? 0) + (isLiked ? 1 : 0);
  const dislikesCount =
    (rydStats?.dislikes ?? details.dislikes ?? video.dislikes ?? 0) + (isDisliked ? 1 : 0);
  const totalVotes = likesCount + dislikesCount;
  const likeRatioPct = totalVotes > 0 ? Math.round((likesCount / totalVotes) * 100) : null;

  const blockedSet = new Set(profile.blockedChannelIds || []);
  const rawUpNext = (
    details.relatedVideos.length > 0
      ? details.relatedVideos
      : allPoolVideos.filter((v) => v.id !== video.id)
  ).filter((v) => !blockedSet.has(v.channelId));
  const filteredUpNext = filterOutShorts(rawUpNext, settings.strictNoShorts);

  useEffect(() => {
    if (filteredUpNext.blockedCount > 0) {
      onShortsBlocked(filteredUpNext.blockedCount);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [video.id, filteredUpNext.blockedCount]);

  const handleSeek = (seconds: number) => {
    playerRef.current?.seekTo(seconds);
  };

  const handleSaveOffline = async (mode: 'audio' | 'video', quality: string) => {
    setOfflineMenuOpen(false);
    setOfflineSaving(true);
    setOfflineStatus({ type: 'ok', text: `Downloading ${mode === 'audio' ? 'Audio M4A' : quality} to Vault…` });
    try {
      const qs = new URLSearchParams({ mode, quality });
      const res = await fetch(`/api/stream/${encodeURIComponent(video.id)}?${qs.toString()}`);
      if (!res.ok) {
        let msg = `Stream server returned HTTP ${res.status}`;
        try {
          const errJson = (await res.json()) as { error?: string; message?: string; code?: string };
          if (errJson.code === 'STREAM_BOT_GUARD') {
            msg = 'Stream source is currently bot-checked from this server IP. Switch to a working custom instance in Settings to save offline.';
          } else if (errJson.message || errJson.error) {
            msg = errJson.message || errJson.error || msg;
          }
        } catch {
          // keep fallback msg
        }
        setOfflineStatus({ type: 'err', text: msg });
        return;
      }
      const blob = await res.blob();
      if (blob.size < 1024) {
        setOfflineStatus({ type: 'err', text: 'Received empty media payload from stream proxy.' });
        return;
      }
      await idbSaveOfflineMedia({
        id: video.id,
        title: shownTitle,
        channelName: details.channelName || video.channelName,
        channelAvatar: details.channelAvatar || video.channelAvatar,
        thumbnail: details.thumbnail || video.thumbnail,
        duration: details.duration || video.duration || 0,
        mode,
        quality,
        mimeType: blob.type || (mode === 'audio' ? 'audio/mp4' : 'video/mp4'),
        sizeBytes: blob.size,
        savedAt: Date.now(),
        blob,
      });
      const mb = (blob.size / (1024 * 1024)).toFixed(1);
      setOfflineStatus({ type: 'ok', text: `Saved offline (${mb} MB) in Library Vault.` });
      onOfflineSaved?.();
    } catch (err) {
      setOfflineStatus({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to save media offline.',
      });
    } finally {
      setOfflineSaving(false);
    }
  };

  useImperativeHandle(ref, () => ({
    play: () => playerRef.current?.play(),
    pause: () => playerRef.current?.pause(),
    togglePlay: () => playerRef.current?.togglePlay(),
    seekTo: (seconds: number) => playerRef.current?.seekTo(seconds),
    seekRelative: (delta: number) => playerRef.current?.seekRelative(delta),
    setSpeed: (rate: number) => playerRef.current?.setSpeed(rate),
    setQuality: (q: string) => playerRef.current?.setQuality(q),
    setAudioOnly: (enabled: boolean) => setAudioOnly(enabled),
    setSleepTimer: (mins: number | null) => playerRef.current?.setSleepTimer(mins),
    triggerAiSummary: (language) => {
      if (language) onUpdateSettings({ ...settings, aiLanguage: language });
      setAiOpen(true);
      setSideTab('ai');
      setAiAutoTrigger({ mode: 'summary', token: Date.now() });
    },
    triggerAiTimestamps: (language) => {
      if (language) onUpdateSettings({ ...settings, aiLanguage: language });
      setAiOpen(true);
      setSideTab('ai');
      setAiAutoTrigger({ mode: 'timestamps', token: Date.now() });
    },
    getPlayerState: () => ({
      playing: playerRef.current?.isPlaying() || false,
      currentTime: playerRef.current?.getCurrentTime() || 0,
      duration: details.duration || video.duration || 0,
      audioOnly,
    }),
  }));

  const watchLaterIds = new Set(profile.watchLater.map((v) => v.id));
  const messages = aiMessagesByVideo[video.id] || [];

  return (
    <div className="space-y-4">
      {/* Top back bar */}
      <div
        className="flex flex-wrap items-center justify-between gap-2 sm:gap-4"
        onTouchStart={(e) => {
          swipeStartY.current = e.touches[0]?.clientY ?? null;
        }}
        onTouchEnd={(e) => {
          if (swipeStartY.current === null || !onMinimize) return;
          const dy = (e.changedTouches[0]?.clientY ?? 0) - swipeStartY.current;
          swipeStartY.current = null;
          if (dy > 60) onMinimize();
        }}
      >
        <button
          type="button"
          onClick={onBack}
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg px-2 text-sm font-medium text-slate-300 hover:bg-[#131926] hover:text-slate-100 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <ArrowLeft className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="sm:hidden">Back</span>
          <span className="hidden sm:inline">Back to Feed</span>
        </button>

        <div className="flex items-center gap-1.5 sm:gap-2">
          {onMinimize && (
            <button
              type="button"
              onClick={onMinimize}
              aria-label="Minimize to mini player"
              title="Minimize to floating mini-player"
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[#1E2636] bg-[#0D111A] px-2.5 sm:px-3 text-xs font-medium text-slate-300 hover:bg-[#131926] hover:text-slate-100 gpu-transition cursor-pointer whitespace-nowrap"
            >
              <Minimize2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Minimize</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setAudioOnly((v) => !v)}
            className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border px-2.5 sm:px-3 text-xs font-medium gpu-transition cursor-pointer whitespace-nowrap ${
              audioOnly
                ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                : 'border-[#1E2636] bg-[#0D111A] text-slate-300 hover:bg-[#131926]'
            }`}
          >
            <Headphones className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{audioOnly ? 'Audio ON' : 'Audio'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setAiOpen((prev) => {
                const next = !prev;
                if (next) setSideTab('ai');
                return next;
              });
            }}
            aria-expanded={aiOpen}
            className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border px-2.5 sm:px-3 text-xs font-medium gpu-transition cursor-pointer whitespace-nowrap ${
              aiOpen
                ? 'border-violet-500/50 bg-violet-500/15 text-violet-200'
                : 'border-[#1E2636] bg-[#0D111A] text-slate-200 hover:bg-[#131926]'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5 text-violet-400" aria-hidden="true" />
            <span>Ask AI</span>
          </button>
        </div>
      </div>

      {/* Main Split Grid */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
        {/* Left: Player & Metadata */}
        <div className={aiOpen ? 'lg:col-span-8 space-y-4' : 'lg:col-span-12 space-y-4'}>
          <MediaPlayer
            ref={playerRef}
            video={details}
            settings={settings}
            sponsorSegments={sponsorSegments}
            initialProgress={initialProgress}
            audioOnly={audioOnly}
            isHotspotSlow={isHotspotSlow}
            onToggleAudioOnly={() => setAudioOnly((v) => !v)}
            onProgress={(sec, delta) => onProgress(video, sec, delta)}
            onEnded={() => {
              if (onNext) {
                onNext();
              } else {
                const next = filteredUpNext.allowed[0];
                if (next) onSelectVideo(next);
              }
            }}
            onNext={onNext}
            onPrev={onPrev}
            onPlayStateChange={onPlayStateChange}
          />

          {/* Title & Source Metadata */}
          <div className="space-y-3">
            <div>
              <h1 className="text-lg sm:text-xl font-bold leading-snug text-slate-100">
                {shownTitle}
              </h1>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-400 tabular-nums">
                {(details.viewsText || video.viewsText) && (
                  <span className="font-medium text-slate-300">
                    {details.viewsText || video.viewsText}
                  </span>
                )}
                {(details.publishedText || video.publishedText) && (
                  <>
                    {(details.viewsText || video.viewsText) && <span aria-hidden="true">·</span>}
                    <span>{details.publishedText || video.publishedText}</span>
                  </>
                )}
                {details.instanceUsed && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{details.instanceUsed}</span>
                  </>
                )}
                {loading && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-sky-400">Syncing stream &amp; SponsorBlock…</span>
                  </>
                )}
                {!loading && sponsorSegments.length > 0 && settings.sponsorBlockEnabled && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-amber-300">
                      {sponsorSegments.length} skip {sponsorSegments.length === 1 ? 'segment' : 'segments'}
                    </span>
                  </>
                )}
                {isDeArrowModified && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-slate-400">DeArrow cleaned</span>
                  </>
                )}
              </div>
            </div>

            {/* Channel & Actions Row */}
            <div className="flex flex-wrap items-center justify-between gap-4 border-y border-[#1E2636] py-3">
              <div className="flex items-center gap-3 min-w-0">
                <ChannelAvatar
                  src={details.channelAvatar || video.channelAvatar}
                  name={details.channelName || video.channelName}
                  size="md"
                />
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-slate-100">
                    {details.channelName || video.channelName}
                  </p>
                  <p className="text-xs text-slate-400 tabular-nums">
                    {details.publishedText || video.publishedText || 'Local channel'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    onToggleSubscribe({
                      ...video,
                      channelId: details.channelId || video.channelId,
                      channelName: details.channelName || video.channelName,
                      channelAvatar: details.channelAvatar || video.channelAvatar,
                    })
                  }
                  className={`ml-2 min-h-[38px] rounded-xl px-4 text-xs font-semibold gpu-transition cursor-pointer whitespace-nowrap ${
                    isSubscribed
                      ? 'border border-[#1E2636] bg-[#131926] text-slate-200 hover:bg-[#192131]'
                      : 'bg-sky-500 text-[#07090E] hover:bg-sky-400'
                  }`}
                >
                  {isSubscribed ? 'Subscribed' : 'Subscribe'}
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {/* Like / Dislike Ratio Control */}
                <div className="flex flex-col">
                  <div className="inline-flex items-center overflow-hidden rounded-xl border border-[#1E2636] bg-[#0D111A]">
                    <button
                      type="button"
                      onClick={() => onToggleLike(video, true)}
                      aria-label="Like video"
                      className={`inline-flex min-h-[38px] items-center gap-1.5 px-3 text-xs font-medium cursor-pointer tabular-nums ${
                        isLiked ? 'text-sky-400 bg-sky-500/10' : 'text-slate-200 hover:bg-[#131926]'
                      }`}
                    >
                      <ThumbsUp className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{likesCount > 0 ? formatCompactCount(likesCount) : 'Like'}</span>
                    </button>
                    {settings.returnDislikesEnabled && (
                      <>
                        <div className="h-5 w-px bg-[#1E2636]" />
                        <button
                          type="button"
                          onClick={() => onToggleLike(video, false)}
                          aria-label="Dislike video"
                          className={`inline-flex min-h-[38px] items-center gap-1.5 px-3 text-xs font-medium cursor-pointer tabular-nums ${
                            isDisliked ? 'text-amber-400 bg-amber-500/10' : 'text-slate-300 hover:bg-[#131926]'
                          }`}
                        >
                          <ThumbsDown className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{dislikesCount > 0 ? formatCompactCount(dislikesCount) : '—'}</span>
                        </button>
                      </>
                    )}
                  </div>
                  {settings.returnDislikesEnabled && likeRatioPct !== null && (
                    <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-[#1E2636]" title={`${likeRatioPct}% positive`}>
                      <div
                        className="h-full bg-sky-400"
                        style={{ width: `${likeRatioPct}%` }}
                      />
                    </div>
                  )}
                </div>

                {/* Watch Later */}
                <button
                  type="button"
                  onClick={() => onToggleWatchLater(video)}
                  className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border px-3 text-xs font-medium cursor-pointer whitespace-nowrap ${
                    isInWatchLater
                      ? 'border-sky-500/40 bg-sky-500/10 text-sky-300'
                      : 'border-[#1E2636] bg-[#0D111A] text-slate-200 hover:bg-[#131926]'
                  }`}
                >
                  {isInWatchLater ? <Check className="h-3.5 w-3.5" /> : <Clock className="h-3.5 w-3.5" />}
                  <span>{isInWatchLater ? 'Saved' : 'Watch Later'}</span>
                </button>

                {/* Save Offline to IndexedDB Vault */}
                <div className="relative">
                  <button
                    type="button"
                    disabled={offlineSaving}
                    onClick={() => {
                      setPlaylistMenuOpen(false);
                      setOfflineMenuOpen((v) => !v);
                    }}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[#1E2636] bg-[#0D111A] px-3 text-xs font-medium text-slate-200 hover:bg-[#131926] cursor-pointer whitespace-nowrap disabled:opacity-60"
                  >
                    {offlineSaving ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-400" />
                    ) : (
                      <Download className="h-3.5 w-3.5 text-emerald-400" />
                    )}
                    <span>Save Offline</span>
                  </button>
                  {offlineMenuOpen && (
                    <div className="absolute right-0 top-11 z-30 w-52 rounded-xl border border-[#1E2636] bg-[#0D111A] p-2 space-y-1 shadow-2xl">
                      <p className="px-2 py-1 text-[11px] font-semibold text-slate-400">
                        Save to Library Vault
                      </p>
                      <button
                        type="button"
                        onClick={() => void handleSaveOffline('audio', 'audio')}
                        className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-xs text-slate-200 hover:bg-[#131926] cursor-pointer"
                      >
                        <span>Audio M4A</span>
                        <Headphones className="h-3.5 w-3.5 text-emerald-400" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleSaveOffline('video', '360p')}
                        className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-xs text-slate-200 hover:bg-[#131926] cursor-pointer"
                      >
                        <span>Video 360p (Saver)</span>
                        <Download className="h-3.5 w-3.5 text-sky-400" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleSaveOffline('video', '720p')}
                        className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-xs text-slate-200 hover:bg-[#131926] cursor-pointer"
                      >
                        <span>Video 720p HD</span>
                        <Download className="h-3.5 w-3.5 text-violet-400" />
                      </button>
                    </div>
                  )}
                </div>

                {/* Not Interested / Suppress Channel */}
                {onNotInterested && (
                  <button
                    type="button"
                    onClick={() => onNotInterested(video)}
                    title="Hide this channel from local recommendations"
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[#1E2636] bg-[#0D111A] px-3 text-xs font-medium text-slate-300 hover:border-amber-500/40 hover:text-amber-200 cursor-pointer whitespace-nowrap"
                  >
                    <EyeOff className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">Not Interested</span>
                  </button>
                )}

                {/* Playlist Save */}
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => {
                      setOfflineMenuOpen(false);
                      setPlaylistMenuOpen((v) => !v);
                    }}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[#1E2636] bg-[#0D111A] px-3 text-xs font-medium text-slate-200 hover:bg-[#131926] cursor-pointer whitespace-nowrap"
                  >
                    <Bookmark className="h-3.5 w-3.5" />
                    <span>Playlist</span>
                  </button>
                  {playlistMenuOpen && (
                    <div className="absolute right-0 top-11 z-30 w-60 rounded-xl border border-[#1E2636] bg-[#0D111A] p-3 space-y-2 shadow-2xl">
                      <p className="text-xs font-semibold text-slate-200">Save to playlist</p>
                      {profile.playlists.length > 0 && (
                        <div className="space-y-1 max-h-36 overflow-y-auto">
                          {profile.playlists.map((pl) => {
                            const has = pl.videos.some((v) => v.id === video.id);
                            return (
                              <button
                                key={pl.id}
                                type="button"
                                onClick={() => onAddToPlaylist(pl.id, video)}
                                className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-xs text-slate-200 hover:bg-[#131926] cursor-pointer"
                              >
                                <span className="truncate">{pl.name}</span>
                                {has ? (
                                  <Check className="h-3.5 w-3.5 text-sky-400 shrink-0" />
                                ) : (
                                  <ListMusic className="h-3.5 w-3.5 text-slate-500 shrink-0" />
                                )}
                              </button>
                            );
                          })}
                        </div>
                      )}
                      <div className="flex gap-1.5 pt-1 border-t border-[#1E2636]">
                        <input
                          type="text"
                          value={newPlName}
                          onChange={(e) => setNewPlName(e.target.value)}
                          placeholder="New playlist…"
                          className="flex-1 min-w-0 rounded-lg border border-[#1E2636] bg-[#07090E] px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const trimmed = newPlName.trim();
                            if (!trimmed) return;
                            onCreatePlaylistAndAdd(trimmed, video);
                            setNewPlName('');
                            setPlaylistMenuOpen(false);
                          }}
                          className="rounded-lg bg-sky-500 px-2.5 text-xs font-semibold text-[#07090E] cursor-pointer"
                        >
                          Add
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {offlineStatus && (
              <div
                role="status"
                className={`rounded-xl border px-3.5 py-2.5 text-xs ${
                  offlineStatus.type === 'ok'
                    ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
                    : 'border-amber-500/35 bg-amber-500/10 text-amber-200'
                }`}
              >
                {offlineStatus.text}
              </div>
            )}

            {/* Full Untruncated Description & SponsorBlock Legend */}
            <div className="rounded-2xl border border-[#1E2636] bg-[#0D111A] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400 pb-2 border-b border-[#1E2636] tabular-nums">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="font-semibold text-slate-200">
                    {details.viewsText || video.viewsText || 'Live stream metadata'}
                  </span>
                  {(details.publishedText || video.publishedText) && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{details.publishedText || video.publishedText}</span>
                    </>
                  )}
                </div>
                {(details.description?.length || 0) > 160 && (
                  <button
                    type="button"
                    onClick={() => setDescExpanded((v) => !v)}
                    className="inline-flex items-center gap-1 text-xs font-medium text-sky-400 hover:text-sky-300 cursor-pointer"
                  >
                    {descExpanded ? (
                      <>
                        <span>Collapse</span>
                        <ChevronUp className="h-3.5 w-3.5" />
                      </>
                    ) : (
                      <>
                        <span>Expand full description</span>
                        <ChevronDown className="h-3.5 w-3.5" />
                      </>
                    )}
                  </button>
                )}
              </div>

              {sponsorSegments.length > 0 && settings.sponsorBlockEnabled && (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[11px] text-slate-400 pb-2 border-b border-[#1E2636]">
                  {sponsorSegments.map((seg) => (
                    <button
                      key={seg.uuid}
                      type="button"
                      onClick={() => handleSeek(seg.segment[1])}
                      className="inline-flex items-center gap-1.5 hover:text-slate-100 cursor-pointer tabular-nums"
                    >
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: CATEGORY_META[seg.category].color }}
                        aria-hidden="true"
                      />
                      <span>
                        {CATEGORY_META[seg.category].shortLabel} {formatTimestamp(seg.segment[0])}–
                        {formatTimestamp(seg.segment[1])}
                      </span>
                    </button>
                  ))}
                </div>
              )}

              <div data-testid="watch-description" className={descExpanded ? '' : 'line-clamp-3 overflow-hidden'}>
                <RichDescription
                  text={details.description || video.description || 'No description provided for this stream.'}
                  onSeek={handleSeek}
                />
              </div>
            </div>
          </div>
        </div>

        {/* Right: Collapsible AI Copilot / Up Next / Chapters */}
        {aiOpen && (
          <aside className="lg:col-span-4 rounded-2xl border border-[#1E2636] bg-[#0D111A] p-4 space-y-4">
            <div className="flex items-center gap-1 rounded-xl bg-[#07090E] p-1 border border-[#1E2636]" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={sideTab === 'ai'}
                onClick={() => setSideTab('ai')}
                className={`flex-1 min-h-[36px] rounded-lg text-xs font-medium gpu-transition cursor-pointer whitespace-nowrap ${
                  sideTab === 'ai'
                    ? 'bg-[#131926] text-violet-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Ask AI
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={sideTab === 'chapters'}
                onClick={() => setSideTab('chapters')}
                className={`flex-1 min-h-[36px] rounded-lg text-xs font-medium gpu-transition cursor-pointer whitespace-nowrap ${
                  sideTab === 'chapters'
                    ? 'bg-[#131926] text-sky-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Chapters ({details.chapters.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={sideTab === 'upnext'}
                onClick={() => setSideTab('upnext')}
                className={`flex-1 min-h-[36px] rounded-lg text-xs font-medium gpu-transition cursor-pointer whitespace-nowrap ${
                  sideTab === 'upnext'
                    ? 'bg-[#131926] text-sky-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Up Next
              </button>
            </div>

            {sideTab === 'ai' && (
              <AiCopilotPanel
                video={details}
                language={settings.aiLanguage}
                onLanguageChange={(lang) => onUpdateSettings({ ...settings, aiLanguage: lang })}
                onSeek={handleSeek}
                messages={messages}
                onMessagesChange={(next) =>
                  setAiMessagesByVideo((prev) => ({ ...prev, [video.id]: next }))
                }
                autoTrigger={aiAutoTrigger}
              />
            )}

            {sideTab === 'chapters' && (
              <div className="space-y-1.5 max-h-[520px] overflow-y-auto pr-1">
                {details.chapters.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-[#1E2636] p-4 text-xs text-slate-400">
                    No chapters found for this video. Try tapping Key Timestamps in Ask AI.
                  </p>
                ) : (
                  details.chapters.map((ch) => (
                    <button
                      key={`${ch.title}-${ch.start}`}
                      type="button"
                      onClick={() => handleSeek(ch.start)}
                      className="flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left text-xs hover:bg-[#131926] cursor-pointer"
                    >
                      <span className="font-medium text-slate-200 line-clamp-1">{ch.title}</span>
                      <span className="font-mono text-[11px] tabular-nums text-sky-400 shrink-0">
                        {formatTimestamp(ch.start)}
                      </span>
                    </button>
                  ))
                )}
              </div>
            )}

            {sideTab === 'upnext' && (
              <div className="space-y-4 max-h-[540px] overflow-y-auto pr-1">
                {filteredUpNext.allowed.slice(0, 8).map((rel) => (
                  <VideoCard
                    key={rel.id}
                    video={rel}
                    compact
                    deArrowEnabled={settings.deArrowEnabled}
                    returnDislikesEnabled={settings.returnDislikesEnabled}
                    isInWatchLater={watchLaterIds.has(rel.id)}
                    onSelect={onSelectVideo}
                    onToggleWatchLater={onToggleWatchLater}
                    onNotInterested={onNotInterested}
                  />
                ))}
              </div>
            )}
          </aside>
        )}
      </div>
    </div>
  );
});
