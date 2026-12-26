import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  BatteryCharging,
  Bell,
  CheckCircle2,
  Home,
  Library,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  WifiOff,
  X,
} from 'lucide-react';
import type {
  AiAppAction,
  AppSettings,
  BackupPayload,
  ChannelSummary,
  VideoSummary,
  WatchProfile,
} from './types/pipestream';
import {
  createDefaultSettings,
  loadSettings,
  loadWatchProfile,
  saveSettings,
  saveWatchProfile,
} from './services/storage';
import { idbLoadSubscriptions, idbSaveSubscriptions } from './services/indexedDb';
import {
  fetchSearchSuggestions,
  fetchTrendingFeed,
  searchVideos,
} from './services/pipedApi';
import { filterOutShorts } from './utils/shortsFilter';
import {
  createEmptyWatchProfile,
  getTopChannels,
  rankFeedVideos,
  recordWatchProgress,
} from './utils/recommendation';
import { useOnlineStatus } from './hooks/usePWAInstall';
import { VideoCard } from './components/VideoCard';
import { WatchView, type WatchViewHandle } from './components/WatchView';
import { SubscriptionsView } from './components/SubscriptionsView';
import { LibraryView } from './components/LibraryView';
import { SettingsModal } from './components/SettingsModal';
import { PWAInstallButton } from './components/PWAInstallButton';
import { PingMeter, type NetworkTelemetry } from './components/PingMeter';
import { SignalGuardButton } from './components/SignalGuardButton';
import { AiCommandOverlay } from './components/AiCommandOverlay';
import { MiniPlayer } from './components/MiniPlayer';
import { ChannelAvatar } from './components/ChannelAvatar';

type MainRoute = 'home' | 'subscriptions' | 'library' | 'watch';
type FeedChip = 'for-you' | 'subscriptions' | 'continue' | `channel:${string}`;
type UploadDateFilter = 'all' | 'today' | 'week';
type DurationFilter = 'all' | 'short' | 'medium' | 'long';

export default function App() {
  const isOnline = useOnlineStatus();
  const watchRef = useRef<WatchViewHandle>(null);
  const searchBoxRef = useRef<HTMLFormElement>(null);
  const idbHydratedRef = useRef(false);

  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [profile, setProfile] = useState<WatchProfile>(() => loadWatchProfile());
  const [route, setRoute] = useState<MainRoute>('home');
  const [activeVideo, setActiveVideo] = useState<VideoSummary | null>(null);
  const [miniPlayerMode, setMiniPlayerMode] = useState(false);
  const [isPlayerPlaying, setIsPlayerPlaying] = useState(false);
  const [playQueue, setPlayQueue] = useState<VideoSummary[]>([]);
  const [queueIndex, setQueueIndex] = useState(-1);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [aiOverlayOpen, setAiOverlayOpen] = useState(false);
  const [boostSignal, setBoostSignal] = useState(0);
  const [aiToast, setAiToast] = useState<string | null>(null);
  const [offlineRefreshToken, setOfflineRefreshToken] = useState(0);
  const [networkStats, setNetworkStats] = useState<NetworkTelemetry>({
    devicePingMs: null,
    serverStreamPingMs: null,
    speedMbps: null,
    isHotspotSlow: false,
    isOffline: false,
  });

  const [searchDraft, setSearchDraft] = useState('');
  const [activeQuery, setActiveQuery] = useState('');
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  const [uploadDateFilter, setUploadDateFilter] = useState<UploadDateFilter>('all');
  const [durationFilter, setDurationFilter] = useState<DurationFilter>('all');
  const [activeChip, setActiveChip] = useState<FeedChip>('for-you');

  const [feedVideos, setFeedVideos] = useState<VideoSummary[]>([]);
  const [feedChannels, setFeedChannels] = useState<ChannelSummary[]>([]);
  const [feedLoading, setFeedLoading] = useState(true);
  const [feedMeta, setFeedMeta] = useState<{
    instanceUsed: string;
    isLive: boolean;
    error?: string;
  }>({ instanceUsed: '', isLive: false });

  const [blockedShortsCount, setBlockedShortsCount] = useState(0);
  const [aiConfigured, setAiConfigured] = useState(false);

  // Sync Ultra Battery Saver attribute on <html>
  useEffect(() => {
    document.documentElement.setAttribute(
      'data-battery-saver',
      settings.batterySaverMode ? 'true' : 'false'
    );
    saveSettings(settings);
  }, [settings]);

  // Hydrate subscriptions from IndexedDB once on boot if stored
  useEffect(() => {
    let active = true;
    idbLoadSubscriptions()
      .then((subs) => {
        if (!active) return;
        idbHydratedRef.current = true;
        if (subs && subs.length > 0) {
          setProfile((prev) => {
            if (prev.subscriptions.length === subs.length && prev.subscriptions.every((p, i) => p.channelId === subs[i]?.channelId)) {
              return prev;
            }
            const merged = [...subs];
            for (const s of prev.subscriptions) {
              if (!merged.some((m) => m.channelId === s.channelId)) {
                merged.push(s);
              }
            }
            return { ...prev, subscriptions: merged };
          });
        }
      })
      .catch(() => {
        idbHydratedRef.current = true;
      });
    return () => {
      active = false;
    };
  }, []);

  // Persist watch profile locally + mirror subscriptions into IndexedDB
  useEffect(() => {
    saveWatchProfile(profile);
    if (idbHydratedRef.current) {
      void idbSaveSubscriptions(profile.subscriptions);
    }
  }, [profile]);

  // Auto-dismiss transient toast
  useEffect(() => {
    if (!aiToast) return;
    const t = setTimeout(() => setAiToast(null), 4500);
    return () => clearTimeout(t);
  }, [aiToast]);

  // Close search autocomplete on outside click
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setSuggestionsOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, []);

  // Debounced live search autocomplete suggestions
  useEffect(() => {
    const q = searchDraft.trim();
    if (q.length < 2 || !suggestionsOpen) {
      if (q.length < 2) setSuggestions([]);
      return;
    }
    const timer = setTimeout(() => {
      void fetchSearchSuggestions(q).then((list) => {
        setSuggestions(list.slice(0, 8));
      });
    }, 220);
    return () => clearTimeout(timer);
  }, [searchDraft, suggestionsOpen]);

  // Check server Gemini capability once on boot
  useEffect(() => {
    fetch('/api/health')
      .then((r) => r.json())
      .then((data: { aiConfigured?: boolean }) => {
        setAiConfigured(Boolean(data?.aiConfigured));
      })
      .catch(() => {
        setAiConfigured(false);
      });
  }, []);

  // Load Home (strict long-form) or Search (allows matching Shorts + creator cards + filters)
  const loadFeed = useCallback(
    async (query: string, uploadDate: UploadDateFilter, duration: DurationFilter) => {
      setFeedLoading(true);
      const result = query.trim()
        ? await searchVideos(
            query,
            settings.activeInstanceUrl,
            settings.customInstanceUrl,
            settings.autoFallback,
            true,
            { uploadDate, duration }
          )
        : await fetchTrendingFeed(
            settings.activeInstanceUrl,
            settings.customInstanceUrl,
            settings.autoFallback
          );

      setFeedVideos(result.videos);
      setFeedChannels(result.channels || []);
      setFeedMeta({
        instanceUsed: result.instanceUsed,
        isLive: result.isLive,
        error: result.error,
      });
      setFeedLoading(false);
    },
    [settings.activeInstanceUrl, settings.customInstanceUrl, settings.autoFallback]
  );

  useEffect(() => {
    void loadFeed(activeQuery, uploadDateFilter, durationFilter);
  }, [loadFeed, activeQuery, uploadDateFilter, durationFilter]);

  // Strictly block all Shorts on Home & Up Next pool; allow Shorts in explicit Search Results
  const isSearching = activeQuery.trim().length > 0;
  const homeShortsFiltered = useMemo(
    () => filterOutShorts(feedVideos, settings.strictNoShorts),
    [feedVideos, settings.strictNoShorts]
  );

  useEffect(() => {
    if (!isSearching) {
      setBlockedShortsCount((prev) => Math.max(prev, homeShortsFiltered.blockedCount));
    }
  }, [isSearching, homeShortsFiltered.blockedCount]);

  const topChannels = useMemo(() => getTopChannels(profile, 5), [profile]);
  const blockedChannelSet = useMemo(
    () => new Set(profile.blockedChannelIds || []),
    [profile.blockedChannelIds]
  );

  const rankedVideos = useMemo(() => {
    if (isSearching) {
      return feedVideos;
    }
    const unblocked = homeShortsFiltered.allowed.filter((v) => !blockedChannelSet.has(v.channelId));
    return rankFeedVideos(unblocked, profile, {
      chip: activeChip,
      onlyKnownSignals: activeChip === 'for-you',
    });
  }, [isSearching, feedVideos, activeChip, homeShortsFiltered.allowed, profile, blockedChannelSet]);

  const searchShortsCount = useMemo(
    () => (isSearching ? feedVideos.filter((v) => v.isShort).length : 0),
    [isSearching, feedVideos]
  );

  const watchLaterIds = useMemo(
    () => new Set(profile.watchLater.map((v) => v.id)),
    [profile.watchLater]
  );

  const subscribedIds = useMemo(
    () => new Set(profile.subscriptions.map((s) => s.channelId)),
    [profile.subscriptions]
  );

  const progressById = useMemo(() => {
    const map = new Map<string, number>();
    for (const h of profile.history) {
      if (!h.completed) map.set(h.video.id, h.progressSeconds);
    }
    return map;
  }, [profile.history]);

  // Handlers
  const handleSelectVideo = useCallback((video: VideoSummary, queue?: VideoSummary[]) => {
    if (queue && queue.length > 0) {
      setPlayQueue(queue);
      const idx = queue.findIndex((q) => q.id === video.id);
      setQueueIndex(idx >= 0 ? idx : 0);
    }
    setActiveVideo(video);
    setMiniPlayerMode(false);
    setRoute('watch');
    window.scrollTo({ top: 0, behavior: 'auto' });
    setProfile((prev) => recordWatchProgress(prev, video, 0, 0));
  }, []);

  const handlePlayNext = useCallback(() => {
    if (playQueue.length > 0 && queueIndex >= 0 && queueIndex + 1 < playQueue.length) {
      const nextIdx = queueIndex + 1;
      const nextVid = playQueue[nextIdx];
      setQueueIndex(nextIdx);
      setActiveVideo(nextVid);
      setProfile((prev) => recordWatchProgress(prev, nextVid, 0, 0));
    }
  }, [playQueue, queueIndex]);

  const handlePlayPrev = useCallback(() => {
    if (playQueue.length > 0 && queueIndex > 0) {
      const prevIdx = queueIndex - 1;
      const prevVid = playQueue[prevIdx];
      setQueueIndex(prevIdx);
      setActiveVideo(prevVid);
      setProfile((prev) => recordWatchProgress(prev, prevVid, 0, 0));
    }
  }, [playQueue, queueIndex]);

  const handleMinimizeToMiniPlayer = useCallback(() => {
    if (!activeVideo) return;
    setMiniPlayerMode(true);
    setRoute('home');
  }, [activeVideo]);

  const handleCloseMiniPlayer = useCallback(() => {
    watchRef.current?.pause();
    setMiniPlayerMode(false);
    setActiveVideo(null);
    setPlayQueue([]);
    setQueueIndex(-1);
    setIsPlayerPlaying(false);
  }, []);

  const handleProgress = useCallback(
    (video: VideoSummary, progressSeconds: number, addedWatchSeconds: number) => {
      setProfile((prev) =>
        recordWatchProgress(prev, video, progressSeconds, addedWatchSeconds)
      );
    },
    []
  );

  const handleToggleSubscribe = useCallback((video: VideoSummary) => {
    setProfile((prev) => {
      const exists = prev.subscriptions.some((s) => s.channelId === video.channelId);
      const nextSubs = exists
        ? prev.subscriptions.filter((s) => s.channelId !== video.channelId)
        : [
            {
              channelId: video.channelId,
              channelName: video.channelName,
              avatar: video.channelAvatar,
              subscribedAt: Date.now(),
            },
            ...prev.subscriptions,
          ];
      return { ...prev, subscriptions: nextSubs };
    });
  }, []);

  const handleToggleSubscribeChannel = useCallback((channel: ChannelSummary) => {
    setProfile((prev) => {
      const exists = prev.subscriptions.some((s) => s.channelId === channel.id);
      const nextSubs = exists
        ? prev.subscriptions.filter((s) => s.channelId !== channel.id)
        : [
            {
              channelId: channel.id,
              channelName: channel.name,
              avatar: channel.avatar,
              subscribedAt: Date.now(),
            },
            ...prev.subscriptions,
          ];
      return { ...prev, subscriptions: nextSubs };
    });
    setAiToast((prev) => prev || `Updated subscription for ${channel.name}.`);
  }, []);

  const handleAssignGroup = useCallback((channelId: string, group: string) => {
    setProfile((prev) => ({
      ...prev,
      subscriptions: prev.subscriptions.map((s) =>
        s.channelId === channelId ? { ...s, group } : s
      ),
    }));
  }, []);

  const handleAddGroup = useCallback((name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    setProfile((prev) => {
      const existing = prev.subscriptionGroups || ['Gaming', 'Music', 'Study', 'Tech'];
      if (existing.some((g) => g.toLowerCase() === trimmed.toLowerCase())) return prev;
      return { ...prev, subscriptionGroups: [...existing, trimmed] };
    });
  }, []);

  const handleToggleLike = useCallback((video: VideoSummary, isLike: boolean) => {
    setProfile((prev) => {
      const liked = new Set(prev.likedVideoIds);
      const disliked = new Set(prev.dislikedVideoIds);
      let likedList = prev.likedVideos ? [...prev.likedVideos] : [];
      let likeDelta = 0;
      let dislikeDelta = 0;

      if (isLike) {
        if (liked.has(video.id)) {
          liked.delete(video.id);
          likedList = likedList.filter((v) => v.id !== video.id);
          likeDelta = -1;
        } else {
          liked.add(video.id);
          likedList = [video, ...likedList.filter((v) => v.id !== video.id)].slice(0, 200);
          if (disliked.delete(video.id)) dislikeDelta = -1;
          likeDelta = 1;
        }
      } else {
        if (disliked.has(video.id)) {
          disliked.delete(video.id);
          dislikeDelta = -1;
        } else {
          disliked.add(video.id);
          dislikeDelta = 1;
          if (liked.delete(video.id)) {
            likedList = likedList.filter((v) => v.id !== video.id);
            likeDelta = -1;
          }
        }
      }

      const prevCh = prev.channels[video.channelId] || {
        channelId: video.channelId,
        channelName: video.channelName,
        avatar: video.channelAvatar,
        watchSeconds: 0,
        watchCount: 0,
        likes: 0,
        dislikes: 0,
        lastWatchedAt: Date.now(),
        topics: video.topic ? [video.topic] : [],
      };
      const nextChannels = {
        ...prev.channels,
        [video.channelId]: {
          ...prevCh,
          likes: Math.max(0, prevCh.likes + likeDelta),
          dislikes: Math.max(0, (prevCh.dislikes || 0) + dislikeDelta),
        },
      };

      return {
        ...prev,
        likedVideoIds: Array.from(liked),
        likedVideos: likedList,
        dislikedVideoIds: Array.from(disliked),
        channels: nextChannels,
      };
    });
  }, []);

  const handleNotInterested = useCallback((video: VideoSummary) => {
    setProfile((prev) => {
      const blocked = new Set(prev.blockedChannelIds || []);
      blocked.add(video.channelId);
      return {
        ...prev,
        blockedChannelIds: Array.from(blocked),
        dislikedVideoIds: prev.dislikedVideoIds.includes(video.id)
          ? prev.dislikedVideoIds
          : [video.id, ...prev.dislikedVideoIds],
      };
    });
    setAiToast(`Suppressed ${video.channelName} from your local recommendations.`);
    if (route === 'watch' && activeVideo?.id === video.id) {
      setRoute('home');
      setMiniPlayerMode(false);
    }
  }, [route, activeVideo?.id]);

  const handleUnblockChannel = useCallback((channelId: string) => {
    setProfile((prev) => ({
      ...prev,
      blockedChannelIds: (prev.blockedChannelIds || []).filter((id) => id !== channelId),
    }));
  }, []);

  const handleUnblockTopic = useCallback((topic: string) => {
    setProfile((prev) => ({
      ...prev,
      blockedTopics: (prev.blockedTopics || []).filter((t) => t !== topic),
    }));
  }, []);

  const handleClearDislikes = useCallback(() => {
    setProfile((prev) => {
      const nextChannels = { ...prev.channels };
      for (const id of Object.keys(nextChannels)) {
        nextChannels[id] = { ...nextChannels[id], dislikes: 0 };
      }
      return {
        ...prev,
        dislikedVideoIds: [],
        blockedChannelIds: [],
        blockedTopics: [],
        channels: nextChannels,
      };
    });
    setAiToast('Cleared all local dislikes and blocked channels.');
  }, []);

  const handleToggleWatchLater = useCallback((video: VideoSummary) => {
    setProfile((prev) => {
      const exists = prev.watchLater.some((v) => v.id === video.id);
      return {
        ...prev,
        watchLater: exists
          ? prev.watchLater.filter((v) => v.id !== video.id)
          : [video, ...prev.watchLater],
      };
    });
  }, []);

  const handleCreatePlaylist = useCallback((name: string) => {
    setProfile((prev) => ({
      ...prev,
      playlists: [
        { id: `pl-${Date.now()}`, name, createdAt: Date.now(), videos: [] },
        ...prev.playlists,
      ],
    }));
  }, []);

  const handleCreatePlaylistAndAdd = useCallback((name: string, video: VideoSummary) => {
    setProfile((prev) => ({
      ...prev,
      playlists: [
        { id: `pl-${Date.now()}`, name, createdAt: Date.now(), videos: [video] },
        ...prev.playlists,
      ],
    }));
  }, []);

  const handleAddToPlaylist = useCallback((playlistId: string, video: VideoSummary) => {
    setProfile((prev) => ({
      ...prev,
      playlists: prev.playlists.map((pl) => {
        if (pl.id !== playlistId) return pl;
        const exists = pl.videos.some((v) => v.id === video.id);
        return {
          ...pl,
          videos: exists
            ? pl.videos.filter((v) => v.id !== video.id)
            : [video, ...pl.videos],
        };
      }),
    }));
  }, []);

  const handleRemoveFromPlaylist = useCallback((playlistId: string, videoId: string) => {
    setProfile((prev) => ({
      ...prev,
      playlists: prev.playlists.map((pl) =>
        pl.id === playlistId
          ? { ...pl, videos: pl.videos.filter((v) => v.id !== videoId) }
          : pl
      ),
    }));
  }, []);

  const handleDeletePlaylist = useCallback((playlistId: string) => {
    setProfile((prev) => ({
      ...prev,
      playlists: prev.playlists.filter((pl) => pl.id !== playlistId),
    }));
  }, []);

  const handleUnsubscribe = useCallback((channelId: string) => {
    setProfile((prev) => ({
      ...prev,
      subscriptions: prev.subscriptions.filter((s) => s.channelId !== channelId),
    }));
  }, []);

  const handleImportBackup = useCallback((payload: BackupPayload) => {
    setSettings(payload.settings);
    setProfile(payload.profile);
  }, []);

  const handleResetAllData = useCallback(() => {
    setSettings(createDefaultSettings());
    setProfile(createEmptyWatchProfile());
    setActiveChip('for-you');
    setActiveQuery('');
    setSearchDraft('');
    setUploadDateFilter('all');
    setDurationFilter('all');
    setSettingsOpen(false);
  }, []);

  const runSearch = useCallback((q: string) => {
    const trimmed = q.trim();
    setSearchDraft(trimmed);
    setActiveQuery(trimmed);
    setSuggestionsOpen(false);
    setMiniPlayerMode((prev) => (activeVideo ? true : prev));
    setRoute('home');
  }, [activeVideo]);

  const handleSearchSubmit = (e: FormEvent) => {
    e.preventDefault();
    runSearch(searchDraft);
  };

  const handleShortsBlocked = useCallback((count: number) => {
    setBlockedShortsCount((prev) => Math.max(prev, count));
  }, []);

  const navigateAwayFromWatch = useCallback((target: 'home' | 'subscriptions' | 'library') => {
    if (route === 'watch' && activeVideo) {
      setMiniPlayerMode(true);
    }
    setRoute(target);
  }, [route, activeVideo]);

  // Full-app AI Controller action executor
  const handleExecuteAiActions = useCallback(
    async (actions: AiAppAction[], reply: string) => {
      let shouldCloseOverlay = false;

      for (const action of actions) {
        switch (action.type) {
          case 'search_and_play': {
            const q = (action.query || '').trim();
            if (!q) break;
            const res = await searchVideos(
              q,
              settings.activeInstanceUrl,
              settings.customInstanceUrl,
              settings.autoFallback,
              true
            );
            if (res.videos.length > 0) {
              setFeedVideos(res.videos);
              setFeedChannels(res.channels || []);
              setFeedMeta({ instanceUsed: res.instanceUsed, isLive: res.isLive, error: res.error });
              handleSelectVideo(res.videos[0]);
              setTimeout(() => {
                watchRef.current?.play();
              }, 350);
              shouldCloseOverlay = true;
            } else {
              runSearch(q);
              shouldCloseOverlay = true;
            }
            break;
          }
          case 'search': {
            runSearch(action.query || '');
            shouldCloseOverlay = true;
            break;
          }
          case 'play':
            watchRef.current?.play();
            shouldCloseOverlay = true;
            break;
          case 'pause':
            watchRef.current?.pause();
            break;
          case 'toggle_play':
            watchRef.current?.togglePlay();
            break;
          case 'seek_relative':
            if (typeof action.seconds === 'number') {
              watchRef.current?.seekRelative(action.seconds);
            }
            break;
          case 'seek_to':
            if (typeof action.seconds === 'number') {
              watchRef.current?.seekTo(action.seconds);
            }
            break;
          case 'set_speed':
            if (typeof action.speed === 'number') {
              const clamped = Math.min(3, Math.max(0.5, action.speed));
              watchRef.current?.setSpeed(clamped);
            }
            break;
          case 'set_quality':
            if (action.quality) {
              setSettings((prev) => ({ ...prev, defaultQuality: action.quality! }));
              watchRef.current?.setQuality(action.quality);
            }
            break;
          case 'set_audio_only': {
            const nextAudio = typeof action.enabled === 'boolean' ? action.enabled : true;
            setSettings((prev) => ({ ...prev, preferAudioOnly: nextAudio }));
            watchRef.current?.setAudioOnly(nextAudio);
            break;
          }
          case 'set_battery_saver': {
            const nextSaver = typeof action.enabled === 'boolean' ? action.enabled : true;
            setSettings((prev) => ({ ...prev, batterySaverMode: nextSaver }));
            break;
          }
          case 'subscribe':
            if (activeVideo) handleToggleSubscribe(activeVideo);
            break;
          case 'like_video':
            if (activeVideo) handleToggleLike(activeVideo, true);
            break;
          case 'dislike_video':
            if (activeVideo) handleToggleLike(activeVideo, false);
            break;
          case 'save_watch_later':
            if (activeVideo) handleToggleWatchLater(activeVideo);
            break;
          case 'summarize_video':
            if (activeVideo) {
              setMiniPlayerMode(false);
              setRoute('watch');
              setTimeout(() => {
                watchRef.current?.triggerAiSummary(action.language || 'hinglish');
              }, 80);
              shouldCloseOverlay = true;
            }
            break;
          case 'key_timestamps':
            if (activeVideo) {
              setMiniPlayerMode(false);
              setRoute('watch');
              setTimeout(() => {
                watchRef.current?.triggerAiTimestamps(action.language || 'hinglish');
              }, 80);
              shouldCloseOverlay = true;
            }
            break;
          case 'navigate':
            if (action.route === 'settings') {
              setSettingsOpen(true);
            } else if (action.route === 'subscriptions') {
              navigateAwayFromWatch('subscriptions');
            } else if (action.route === 'library') {
              navigateAwayFromWatch('library');
            } else {
              navigateAwayFromWatch('home');
            }
            shouldCloseOverlay = true;
            break;
          case 'set_sleep_timer':
            watchRef.current?.setSleepTimer(
              typeof action.minutes === 'number' && action.minutes > 0 ? action.minutes : null
            );
            break;
          case 'boost_route':
            setBoostSignal((n) => n + 1);
            shouldCloseOverlay = true;
            break;
          case 'none':
          default:
            break;
        }
      }

      if (reply) setAiToast(reply);
      if (shouldCloseOverlay) setAiOverlayOpen(false);
    },
    [
      settings.activeInstanceUrl,
      settings.customInstanceUrl,
      settings.autoFallback,
      activeVideo,
      handleSelectVideo,
      handleToggleSubscribe,
      handleToggleLike,
      handleToggleWatchLater,
      runSearch,
      navigateAwayFromWatch,
    ]
  );

  const playerStateSnapshot = watchRef.current?.getPlayerState();
  const effectiveHotspotSlow = settings.hotspotSaverEnabled !== false && networkStats.isHotspotSlow;

  return (
    <div className="min-h-screen bg-[#07090E] text-[#F1F5F9] flex flex-col">
      {/* Compact Sticky OLED Top Bar (3 zones) */}
      <header className="sticky top-0 z-30 border-b border-[#1E2636] bg-[#07090E]/95 pt-safe">
        <div className="mx-auto flex h-14 max-w-[1440px] items-center justify-between gap-2 sm:gap-3 px-2.5 sm:px-6">
          {/* Zone 1: Clean single-line brand wordmark */}
          <button
            type="button"
            onClick={() => {
              navigateAwayFromWatch('home');
              setActiveQuery('');
              setSearchDraft('');
              setUploadDateFilter('all');
              setDurationFilter('all');
            }}
            aria-label="PipeStream Home"
            className="flex items-center gap-2 font-display text-base sm:text-lg font-bold tracking-tight text-slate-100 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <svg viewBox="0 0 32 32" className="h-6 w-6 shrink-0" aria-hidden="true">
              <rect width="32" height="32" rx="8" fill="#0D111A" stroke="#1E2636" strokeWidth="1.5" />
              <path d="M11 9.5L23.5 16L11 22.5V9.5Z" fill="#38BDF8" />
              <circle cx="24" cy="8.5" r="2.2" fill="#A78BFA" />
            </svg>
            <span className="hidden sm:inline">PipeStream</span>
          </button>

          {/* Zone 2: Smarter Search input with live autocomplete */}
          <form
            ref={searchBoxRef}
            onSubmit={handleSearchSubmit}
            className="relative flex flex-1 min-w-0 max-w-xl items-center"
          >
            <div className="relative w-full min-w-0">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500"
                aria-hidden="true"
              />
              <label htmlFor="global-search-input" className="sr-only">
                Search videos
              </label>
              <input
                id="global-search-input"
                type="text"
                inputMode="search"
                enterKeyHint="search"
                autoComplete="off"
                value={searchDraft}
                onFocus={() => setSuggestionsOpen(true)}
                onChange={(e) => {
                  setSearchDraft(e.target.value);
                  setSuggestionsOpen(true);
                }}
                placeholder="Search videos, creators…"
                className="h-9 sm:h-10 w-full rounded-xl border border-[#1E2636] bg-[#0D111A] pl-9 pr-8 text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
              />
              {searchDraft && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchDraft('');
                    setActiveQuery('');
                    setSuggestions([]);
                    setUploadDateFilter('all');
                    setDurationFilter('all');
                  }}
                  aria-label="Clear search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-100 cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>

            {suggestionsOpen && suggestions.length > 0 && (
              <div
                role="listbox"
                aria-label="Search suggestions"
                className="absolute left-0 right-0 top-11 z-40 rounded-xl border border-[#1E2636] bg-[#0D111A] py-1.5 shadow-2xl overflow-hidden"
              >
                {suggestions.map((s) => (
                  <button
                    key={s}
                    type="button"
                    role="option"
                    aria-selected={false}
                    onClick={() => runSearch(s)}
                    className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs text-slate-200 hover:bg-[#131926] hover:text-white cursor-pointer"
                  >
                    <Search className="h-3.5 w-3.5 text-slate-500 shrink-0" aria-hidden="true" />
                    <span className="truncate">{s}</span>
                  </button>
                ))}
              </div>
            )}
          </form>

          {/* Zone 3: Desktop Nav, Live Ping Meter, Glowing AI Controller & Settings */}
          <nav className="flex items-center gap-1.5 sm:gap-2 shrink-0" aria-label="Primary">
            <button
              type="button"
              onClick={() => navigateAwayFromWatch('home')}
              className={`hidden lg:inline-flex min-h-[38px] items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                route === 'home' ? 'text-sky-400' : 'text-slate-300 hover:text-white'
              }`}
            >
              <Home className="h-4 w-4" aria-hidden="true" />
              <span>Home</span>
            </button>

            <button
              type="button"
              onClick={() => navigateAwayFromWatch('subscriptions')}
              className={`hidden lg:inline-flex min-h-[38px] items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                route === 'subscriptions' ? 'text-sky-400' : 'text-slate-300 hover:text-white'
              }`}
            >
              <Bell className="h-4 w-4" aria-hidden="true" />
              <span>Subscriptions</span>
            </button>

            <button
              type="button"
              onClick={() => navigateAwayFromWatch('library')}
              className={`hidden lg:inline-flex min-h-[38px] items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                route === 'library' ? 'text-sky-400' : 'text-slate-300 hover:text-white'
              }`}
            >
              <Library className="h-4 w-4" aria-hidden="true" />
              <span>Library</span>
            </button>

            <PingMeter
              activeInstanceUrl={settings.activeInstanceUrl}
              onSelectInstance={(url) =>
                setSettings((prev) => ({ ...prev, activeInstanceUrl: url }))
              }
              boostSignal={boostSignal}
              onNetworkStats={setNetworkStats}
            />

            <SignalGuardButton />

            <button
              type="button"
              onClick={() => setAiOverlayOpen(true)}
              aria-label="Open AI App Controller"
              className="ai-header-btn inline-flex h-9 items-center gap-1.5 rounded-full bg-violet-500/20 px-2.5 sm:px-3 text-xs font-semibold text-violet-200 hover:bg-violet-500/30 gpu-transition cursor-pointer whitespace-nowrap shrink-0"
            >
              <Sparkles className="h-3.5 w-3.5 text-violet-300" aria-hidden="true" />
              <span>AI</span>
            </button>

            <button
              type="button"
              onClick={() =>
                setSettings((prev) => ({
                  ...prev,
                  batterySaverMode: !prev.batterySaverMode,
                }))
              }
              aria-label="Toggle Ultra Battery Saver Mode"
              title={
                settings.batterySaverMode
                  ? 'Ultra Battery Saver ON (animations off)'
                  : 'Enable Ultra Battery Saver Mode'
              }
              className={`hidden sm:flex h-9 w-9 items-center justify-center rounded-xl border gpu-transition cursor-pointer ${
                settings.batterySaverMode
                  ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                  : 'border-[#1E2636] bg-[#0D111A] text-slate-300 hover:bg-[#131926]'
              }`}
            >
              <BatteryCharging className="h-4 w-4" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              aria-label="Open settings"
              className="hidden md:flex h-9 w-9 items-center justify-center rounded-xl border border-[#1E2636] bg-[#0D111A] text-slate-200 hover:bg-[#131926] cursor-pointer"
            >
              <Settings className="h-4 w-4" aria-hidden="true" />
            </button>

            <div className="hidden xl:block">
              <PWAInstallButton />
            </div>
          </nav>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto w-full max-w-[1440px] flex-1 px-3 sm:px-6 pt-5 pb-8">
        {route === 'home' && (
          <div className="space-y-5">
            {/* Personalization Filter Chips on Home (zero Shorts tab/button) */}
            {!isSearching && (
              <div
                className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1"
                role="tablist"
                aria-label="Feed filter"
              >
                <FilterChip
                  active={activeChip === 'for-you'}
                  label="For You"
                  onClick={() => setActiveChip('for-you')}
                />
                <FilterChip
                  active={activeChip === 'subscriptions'}
                  label="Subscriptions"
                  onClick={() => setActiveChip('subscriptions')}
                />
                <FilterChip
                  active={activeChip === 'continue'}
                  label="Continue Watching"
                  onClick={() => setActiveChip('continue')}
                />
                {topChannels.map((ch) => (
                  <FilterChip
                    key={ch.channelId}
                    active={activeChip === `channel:${ch.channelId}`}
                    label={ch.channelName}
                    onClick={() => setActiveChip(`channel:${ch.channelId}`)}
                  />
                ))}
              </div>
            )}

            {/* Search Filter Pills */}
            {isSearching && (
              <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
                <SmallFilterPill
                  active={uploadDateFilter === 'all' && durationFilter === 'all'}
                  label="All"
                  onClick={() => {
                    setUploadDateFilter('all');
                    setDurationFilter('all');
                  }}
                />
                <SmallFilterPill
                  active={uploadDateFilter === 'today'}
                  label="Today"
                  onClick={() => setUploadDateFilter((d) => (d === 'today' ? 'all' : 'today'))}
                />
                <SmallFilterPill
                  active={uploadDateFilter === 'week'}
                  label="This week"
                  onClick={() => setUploadDateFilter((d) => (d === 'week' ? 'all' : 'week'))}
                />
                <span className="h-4 w-px bg-[#1E2636] shrink-0" aria-hidden="true" />
                <SmallFilterPill
                  active={durationFilter === 'short'}
                  label="Under 4m"
                  onClick={() => setDurationFilter((d) => (d === 'short' ? 'all' : 'short'))}
                />
                <SmallFilterPill
                  active={durationFilter === 'medium'}
                  label="4–20m"
                  onClick={() => setDurationFilter((d) => (d === 'medium' ? 'all' : 'medium'))}
                />
                <SmallFilterPill
                  active={durationFilter === 'long'}
                  label="20m+"
                  onClick={() => setDurationFilter((d) => (d === 'long' ? 'all' : 'long'))}
                />
              </div>
            )}

            {/* Quiet status row */}
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                {isSearching ? (
                  <span className="text-slate-200 font-medium">
                    Results for “{activeQuery}”
                    {searchShortsCount > 0 ? ` (${searchShortsCount} matching short${searchShortsCount === 1 ? '' : 's'} included)` : ''}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-slate-300">
                    <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                    <span>
                      {settings.strictNoShorts
                        ? `Long-form only (${blockedShortsCount} Shorts filtered)`
                        : 'No-Shorts filter paused'}
                    </span>
                  </span>
                )}
                {feedMeta.instanceUsed && (
                  <span className="inline-flex items-center gap-1.5">
                    <span className="hidden sm:inline" aria-hidden="true">·</span>
                    <span>
                      {feedMeta.isLive
                        ? `Live: ${feedMeta.instanceUsed.replace(/^https?:\/\//, '')}`
                        : feedMeta.instanceUsed}
                    </span>
                  </span>
                )}
              </div>

              <button
                type="button"
                onClick={() => void loadFeed(activeQuery, uploadDateFilter, durationFilter)}
                disabled={feedLoading}
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg px-2.5 text-xs text-slate-300 hover:bg-[#131926] hover:text-white cursor-pointer disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${feedLoading ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>Refresh</span>
              </button>
            </div>

            {/* Creator Channel Cards at Top of Search Results */}
            {isSearching && !feedLoading && feedChannels.length > 0 && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {feedChannels.slice(0, 3).map((ch) => {
                  const isSub = subscribedIds.has(ch.id);
                  return (
                    <div
                      key={ch.id}
                      data-testid="search-channel-card"
                      className="flex items-center justify-between gap-3 rounded-2xl border border-[#1E2636] bg-[#0D111A] p-3.5"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <ChannelAvatar src={ch.avatar} name={ch.name} size="md" />
                        <div className="min-w-0">
                          <p className="flex items-center gap-1 truncate text-sm font-semibold text-slate-100">
                            <span className="truncate">{ch.name}</span>
                            {ch.verified && (
                              <CheckCircle2 className="h-3.5 w-3.5 text-sky-400 shrink-0" aria-hidden="true" />
                            )}
                          </p>
                          <p className="truncate text-xs text-slate-400">
                            {ch.subscribersText || ch.handle || 'Creator channel'}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleToggleSubscribeChannel(ch)}
                        className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-xl px-3 text-xs font-semibold shrink-0 cursor-pointer whitespace-nowrap ${
                          isSub
                            ? 'border border-[#1E2636] bg-[#131926] text-slate-200 hover:bg-[#192131]'
                            : 'bg-sky-500 text-[#07090E] hover:bg-sky-400'
                        }`}
                      >
                        <Bell className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{isSub ? 'Subscribed' : 'Subscribe'}</span>
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Real engine error notice */}
            {!feedMeta.isLive && !feedLoading && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-[#0D111A] px-4 py-3 text-xs text-amber-200">
                <span>
                  Unable to load live videos right now
                  {feedMeta.error ? ` (${feedMeta.error})` : ''}. Try refreshing or switching to another route.
                </span>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => void loadFeed(activeQuery, uploadDateFilter, durationFilter)}
                    className="font-semibold text-amber-100 hover:text-white whitespace-nowrap cursor-pointer"
                  >
                    Retry
                  </button>
                  <button
                    type="button"
                    onClick={() => setSettingsOpen(true)}
                    className="font-semibold text-sky-400 hover:text-sky-300 whitespace-nowrap cursor-pointer"
                  >
                    Switch API Server
                  </button>
                </div>
              </div>
            )}

            {/* Video Grid */}
            {feedLoading ? (
              <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {Array.from({ length: 8 }).map((_, i) => (
                  <div key={i} className="space-y-3">
                    <div className="aspect-video w-full rounded-xl bg-[#0D111A] border border-[#1E2636]/60" />
                    <div className="h-4 w-4/5 rounded bg-[#0D111A]" />
                    <div className="h-3 w-1/2 rounded bg-[#0D111A]" />
                  </div>
                ))}
              </div>
            ) : rankedVideos.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-[#1E2636] bg-[#0D111A]/50 px-6 py-16 text-center">
                <p className="text-base font-semibold text-slate-200">
                  {activeChip === 'subscriptions' && !isSearching
                    ? 'No subscribed channel videos yet'
                    : activeChip === 'continue' && !isSearching
                      ? 'No unfinished videos to resume'
                      : 'No matching videos found'}
                </p>
                <p className="mt-1 text-sm text-slate-400">
                  {activeChip === 'subscriptions' && !isSearching
                    ? 'Subscribe to a channel while watching to build your personal feed.'
                    : 'Try another search query or switch back to For You.'}
                </p>
                {(activeChip !== 'for-you' || isSearching) && (
                  <button
                    type="button"
                    onClick={() => {
                      setActiveChip('for-you');
                      setActiveQuery('');
                      setSearchDraft('');
                      setUploadDateFilter('all');
                      setDurationFilter('all');
                    }}
                    className="mt-4 min-h-[40px] rounded-xl bg-sky-500 px-4 text-xs font-semibold text-[#07090E] cursor-pointer"
                  >
                    Back to For You
                  </button>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-x-5 gap-y-7 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {rankedVideos.map((video) => (
                  <VideoCard
                    key={video.id}
                    video={video}
                    deArrowEnabled={settings.deArrowEnabled}
                    returnDislikesEnabled={settings.returnDislikesEnabled}
                    progressSeconds={progressById.get(video.id) || 0}
                    isInWatchLater={watchLaterIds.has(video.id)}
                    onSelect={handleSelectVideo}
                    onToggleWatchLater={handleToggleWatchLater}
                    onNotInterested={!isSearching ? handleNotInterested : undefined}
                  />
                ))}
              </div>
            )}
          </div>
        )}

        {route === 'subscriptions' && (
          <SubscriptionsView
            subscriptions={profile.subscriptions}
            groups={profile.subscriptionGroups || ['Gaming', 'Music', 'Study', 'Tech']}
            deArrowEnabled={settings.deArrowEnabled}
            returnDislikesEnabled={settings.returnDislikesEnabled}
            watchLaterIds={watchLaterIds}
            progressById={progressById}
            onSelectVideo={handleSelectVideo}
            onToggleWatchLater={handleToggleWatchLater}
            onUnsubscribe={handleUnsubscribe}
            onAssignGroup={handleAssignGroup}
            onAddGroup={handleAddGroup}
          />
        )}

        {route === 'library' && (
          <LibraryView
            profile={profile}
            deArrowEnabled={settings.deArrowEnabled}
            returnDislikesEnabled={settings.returnDislikesEnabled}
            offlineRefreshToken={offlineRefreshToken}
            onSelectVideo={handleSelectVideo}
            onToggleWatchLater={handleToggleWatchLater}
            onUnsubscribe={handleUnsubscribe}
            onCreatePlaylist={handleCreatePlaylist}
            onDeletePlaylist={handleDeletePlaylist}
            onRemoveFromPlaylist={handleRemoveFromPlaylist}
            onClearHistory={() =>
              setProfile((prev) => ({ ...prev, history: [] }))
            }
            onUnblockChannel={handleUnblockChannel}
            onUnblockTopic={handleUnblockTopic}
            onClearDislikes={handleClearDislikes}
          />
        )}

        {/* Keep WatchView mounted while minimized to preserve live playback & Web Audio FX */}
        {activeVideo && (
          <div className={route === 'watch' && !miniPlayerMode ? 'block' : 'hidden'}>
            <WatchView
              ref={watchRef}
              video={activeVideo}
              settings={settings}
              profile={profile}
              allPoolVideos={homeShortsFiltered.allowed}
              isHotspotSlow={effectiveHotspotSlow}
              onBack={() => {
                setMiniPlayerMode(false);
                setRoute('home');
              }}
              onMinimize={handleMinimizeToMiniPlayer}
              onSelectVideo={handleSelectVideo}
              onProgress={handleProgress}
              onToggleSubscribe={handleToggleSubscribe}
              onToggleLike={handleToggleLike}
              onToggleWatchLater={handleToggleWatchLater}
              onNotInterested={handleNotInterested}
              onAddToPlaylist={handleAddToPlaylist}
              onCreatePlaylistAndAdd={handleCreatePlaylistAndAdd}
              onUpdateSettings={setSettings}
              onShortsBlocked={handleShortsBlocked}
              onNext={playQueue.length > 0 && queueIndex + 1 < playQueue.length ? handlePlayNext : undefined}
              onPrev={playQueue.length > 0 && queueIndex > 0 ? handlePlayPrev : undefined}
              onPlayStateChange={setIsPlayerPlaying}
              onOfflineSaved={() => setOfflineRefreshToken((n) => n + 1)}
            />
          </div>
        )}
      </main>

      {/* Animated Creator Signature Footer */}
      <footer className="mx-auto w-full max-w-[1440px] border-t border-[#1E2636]/70 px-4 pt-6 pb-20 md:pb-8 flex flex-col items-center justify-center gap-2 text-center">
        <div className="signature-badge inline-flex items-center rounded-full border border-sky-400/25 px-4 py-1.5">
          <span className="signature-text text-xs font-semibold tracking-wide">
            ⚡ Made by Ansh Maurya
          </span>
        </div>
      </footer>

      {/* Mobile / Narrow Tablet Bottom Navigation Bar (4 tabs) */}
      <nav
        aria-label="Mobile navigation"
        className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-4 border-t border-[#1E2636] bg-[#07090E]/95 pb-safe md:hidden"
      >
        <button
          type="button"
          onClick={() => navigateAwayFromWatch('home')}
          className={`flex h-14 flex-col items-center justify-center gap-0.5 text-[11px] font-medium cursor-pointer ${
            route === 'home' ? 'text-sky-400' : 'text-slate-400'
          }`}
        >
          <Home className="h-5 w-5" aria-hidden="true" />
          <span>Home</span>
        </button>
        <button
          type="button"
          onClick={() => navigateAwayFromWatch('subscriptions')}
          className={`flex h-14 flex-col items-center justify-center gap-0.5 text-[11px] font-medium cursor-pointer ${
            route === 'subscriptions' ? 'text-sky-400' : 'text-slate-400'
          }`}
        >
          <Bell className="h-5 w-5" aria-hidden="true" />
          <span>Subs</span>
        </button>
        <button
          type="button"
          onClick={() => navigateAwayFromWatch('library')}
          className={`flex h-14 flex-col items-center justify-center gap-0.5 text-[11px] font-medium cursor-pointer ${
            route === 'library' ? 'text-sky-400' : 'text-slate-400'
          }`}
        >
          <Library className="h-5 w-5" aria-hidden="true" />
          <span>Library</span>
        </button>
        <button
          type="button"
          onClick={() => setSettingsOpen(true)}
          className="flex h-14 flex-col items-center justify-center gap-0.5 text-[11px] font-medium text-slate-400 cursor-pointer"
        >
          <Settings className="h-5 w-5" aria-hidden="true" />
          <span>Settings</span>
        </button>
      </nav>

      {/* Draggable Floating Mini-Player */}
      {miniPlayerMode && activeVideo && route !== 'watch' && (
        <MiniPlayer
          video={activeVideo}
          playing={isPlayerPlaying}
          onTogglePlay={() => watchRef.current?.togglePlay()}
          onExpand={() => {
            setMiniPlayerMode(false);
            setRoute('watch');
          }}
          onClose={handleCloseMiniPlayer}
        />
      )}

      {/* AI / Local Action Confirmation Toast */}
      {aiToast && (
        <div
          role="status"
          className="animate-toast-in fixed bottom-16 right-3 left-3 sm:left-auto sm:right-6 md:bottom-6 z-40 flex items-center justify-between gap-3 rounded-xl border border-violet-500/40 bg-[#0D111A] px-4 py-2.5 text-xs font-medium text-slate-100 shadow-2xl max-w-md"
        >
          <span className="inline-flex items-center gap-2 min-w-0">
            <Sparkles className="h-3.5 w-3.5 text-violet-400 shrink-0" aria-hidden="true" />
            <span className="truncate">{aiToast}</span>
          </span>
          <button
            type="button"
            onClick={() => setAiToast(null)}
            aria-label="Dismiss notification"
            className="text-slate-400 hover:text-white shrink-0 cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Offline Banner */}
      {!isOnline && (
        <div
          role="status"
          className="fixed bottom-16 left-4 z-40 flex items-center gap-2 rounded-xl border border-amber-500/40 bg-[#0D111A] px-3.5 py-2 text-xs font-medium text-amber-200 md:bottom-4"
        >
          <WifiOff className="h-4 w-4 text-amber-400" aria-hidden="true" />
          <span>Offline mode — showing cached &amp; local Vault</span>
        </div>
      )}

      {/* Floating Voice + Text AI App Controller */}
      <AiCommandOverlay
        open={aiOverlayOpen}
        onClose={() => setAiOverlayOpen(false)}
        appState={{
          route: route === 'subscriptions' ? 'home' : route,
          activeVideoTitle: activeVideo?.title,
          playing: playerStateSnapshot?.playing,
          currentTime: playerStateSnapshot?.currentTime,
          duration: playerStateSnapshot?.duration,
          audioOnly: playerStateSnapshot?.audioOnly ?? settings.preferAudioOnly,
          batterySaver: settings.batterySaverMode,
        }}
        onExecuteActions={handleExecuteAiActions}
      />

      {/* Settings Modal */}
      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={settings}
        profile={profile}
        blockedShortsCount={blockedShortsCount}
        aiConfigured={aiConfigured}
        onUpdateSettings={setSettings}
        onImportBackup={handleImportBackup}
        onResetAllData={handleResetAllData}
      />
    </div>
  );
}

function FilterChip({
  label,
  active,
  onClick,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={`min-h-[38px] rounded-lg px-3.5 text-xs font-medium whitespace-nowrap shrink-0 gpu-transition cursor-pointer ${
        active
          ? 'bg-sky-500 text-[#07090E] font-semibold'
          : 'border border-[#1E2636] bg-[#0D111A] text-slate-300 hover:bg-[#131926] hover:text-slate-100'
      }`}
    >
      {label}
    </button>
  );
}

function SmallFilterPill({
  label,
  active,
  onClick,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`min-h-[32px] rounded-lg px-2.5 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
        active
          ? 'bg-sky-500/20 border border-sky-500/50 text-sky-300'
          : 'border border-[#1E2636] bg-[#0D111A] text-slate-400 hover:text-slate-100'
      }`}
    >
      {label}
    </button>
  );
}
