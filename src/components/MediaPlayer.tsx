import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Play,
  Pause,
  Volume2,
  VolumeX,
  Maximize,
  Minimize,
  Headphones,
  Video,
  Subtitles,
  PictureInPicture2,
  Moon,
  RotateCcw,
  RotateCw,
  Undo2,
  SlidersHorizontal,
  X,
  Lock,
  Unlock,
  Repeat,
  Sun,
  ZoomIn,
  Wifi,
} from 'lucide-react';
import type {
  AppSettings,
  AudioFxPreset,
  AudioFxSettings,
  CaptionStyleSettings,
  SponsorSegment,
  VideoDetails,
} from '../types/pipestream';
import {
  CATEGORY_META,
  findActiveSkipSegment,
  formatTimestamp,
} from '../utils/sponsorBlock';
import { audioFxEngine, DEFAULT_AUDIO_FX } from '../services/audioFx';
import { idbGetOfflineMedia } from '../services/indexedDb';
import {
  PIPE_LOAD_TIMEOUT_MS,
  buildItag18FallbackCandidates,
  extractCandidatesFromInnertubePlayer,
  extractCandidatesFromInvidious,
  extractCandidatesFromPiped,
  getInvidiousApiHostsForVideo,
  getPipedApiHostsForVideo,
  isAllowedPlayableStreamUrl,
  type ResolvedStreamCandidate,
} from '../utils/streamResolver';

interface DiagnosticEntry {
  id: number;
  time: string;
  source: string;
  status: string;
  detail: string;
}

export interface MediaPlayerHandle {
  seekTo: (seconds: number) => void;
  seekRelative: (deltaSeconds: number) => void;
  play: () => void;
  pause: () => void;
  togglePlay: () => void;
  setSpeed: (rate: number) => void;
  setQuality: (quality: string) => void;
  setSleepTimer: (minutes: number | null) => void;
  getCurrentTime: () => number;
  isPlaying: () => boolean;
}

interface MediaPlayerProps {
  video: VideoDetails;
  settings: AppSettings;
  sponsorSegments: SponsorSegment[];
  initialProgress?: number;
  audioOnly: boolean;
  isHotspotSlow?: boolean;
  onToggleAudioOnly: () => void;
  onProgress: (currentSeconds: number, addedWatchSeconds: number) => void;
  onEnded?: () => void;
  onNext?: () => void;
  onPrev?: () => void;
  onPlayStateChange?: (playing: boolean) => void;
}

const SPEED_OPTIONS = [0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3];
const SLEEP_OPTIONS: Array<{ label: string; value: number | 'end' | null }> = [
  { label: 'Off', value: null },
  { label: '15 min', value: 15 },
  { label: '30 min', value: 30 },
  { label: '45 min', value: 45 },
  { label: '60 min', value: 60 },
  { label: 'End of video', value: 'end' },
];
const FX_PRESETS: Array<{ id: AudioFxPreset; label: string }> = [
  { id: 'flat', label: 'Flat' },
  { id: 'voice', label: 'Clear Voice' },
  { id: 'bass', label: 'Bass Boost' },
  { id: 'cinema', label: 'Cinema' },
];

function isSameOriginMediaUrl(rawUrl: string): boolean {
  if (!rawUrl) return false;
  if (rawUrl.startsWith('blob:') || rawUrl.startsWith('/api/stream/') || rawUrl.startsWith('/api/proxy?')) {
    return true;
  }
  try {
    return new URL(rawUrl, window.location.origin).origin === window.location.origin;
  } catch {
    return false;
  }
}

function formatMediaElementError(el: HTMLMediaElement | null): string {
  const err = el?.error;
  if (!err) return 'Media playback failed';
  switch (err.code) {
    case 1:
      return 'MEDIA_ERR_ABORTED (code 1)';
    case 2:
      return 'MEDIA_ERR_NETWORK (code 2)';
    case 3:
      return 'MEDIA_ERR_DECODE (code 3)';
    case 4:
      return `MEDIA_ERR_SRC_NOT_SUPPORTED (code 4)${err.message ? `: ${err.message}` : ''}`;
    default:
      return `MediaError (code ${err.code})`;
  }
}

async function fetchExternalStreamJson(
  url: string,
  timeoutMs = 8000
): Promise<{ ok: boolean; status: string; data: unknown | null; detail: string }> {
  try {
    const res = await fetch(url, {
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      return { ok: false, status: `HTTP ${res.status}`, data: null, detail: res.statusText || 'Upstream rejected request' };
    }
    const data = await res.json();
    return { ok: true, status: `HTTP ${res.status}`, data, detail: 'JSON received' };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Network error';
    const status = msg.toLowerCase().includes('timeout') || msg.toLowerCase().includes('abort') ? 'TIMEOUT' : 'CORS/NET';
    return { ok: false, status, data: null, detail: msg };
  }
}

export const MediaPlayer = forwardRef<MediaPlayerHandle, MediaPlayerProps>(
  function MediaPlayer(
    {
      video,
      settings,
      sponsorSegments,
      initialProgress = 0,
      audioOnly,
      isHotspotSlow = false,
      onToggleAudioOnly,
      onProgress,
      onEnded,
      onNext,
      onPrev,
      onPlayStateChange,
    },
    ref
  ) {
    const containerRef = useRef<HTMLDivElement>(null);
    const videoRef = useRef<HTMLVideoElement>(null);
    const audioRef = useRef<HTMLAudioElement>(null);
    const syncedAudioRef = useRef<HTMLAudioElement>(null);

    const [selectedQuality, setSelectedQuality] = useState(
      settings.defaultQuality || '720p'
    );
    const [playing, setPlaying] = useState(false);
    const [currentTime, setCurrentTime] = useState(initialProgress);
    const [duration, setDuration] = useState(video.duration || 0);
    const [muted, setMuted] = useState(false);
    const [volume, setVolume] = useState(1);
    const [speed, setSpeed] = useState(1);
    const [holdSpeedActive, setHoldSpeedActive] = useState(false);
    const [brightness, setBrightness] = useState(1);
    const [fitMode, setFitMode] = useState<'contain' | 'cover' | 'zoom'>('contain');
    const [touchLocked, setTouchLocked] = useState(false);

    // A-B Loop
    const [loopA, setLoopA] = useState<number | null>(null);
    const [loopB, setLoopB] = useState<number | null>(null);

    // Studio Audio FX (up to 200% booster!)
    const [audioFx, setAudioFx] = useState<AudioFxSettings>(DEFAULT_AUDIO_FX);

    // Live Hindi / Hinglish Translated Captions
    const [captionStyle, setCaptionStyle] = useState<CaptionStyleSettings>({
      mode: 'off',
      fontSize: 'md',
      bgOpacity: 0.82,
    });
    const [translatedMap, setTranslatedMap] = useState<Record<string, string[]>>({});
    const [translating, setTranslating] = useState(false);

    // Offline blob URL if saved in IndexedDB
    const [offlineBlobUrl, setOfflineBlobUrl] = useState<string | null>(null);

    const [isFullscreen, setIsFullscreen] = useState(false);
    const [showControls, setShowControls] = useState(true);
    const [openMenu, setOpenMenu] = useState<
      'quality' | 'speed' | 'sleep' | 'fx' | 'cc' | null
    >(null);
    const [sleepOption, setSleepOption] = useState<number | 'end' | null>(null);
    const [sleepRemainingSec, setSleepRemainingSec] = useState<number | null>(null);
    const [skipToast, setSkipToast] = useState<{
      segment: SponsorSegment;
      fromTime: number;
    } | null>(null);
    const [seekFeedback, setSeekFeedback] = useState<'back' | 'forward' | null>(null);
    const [gestureHud, setGestureHud] = useState<string | null>(null);
    const [mediaError, setMediaError] = useState<string | null>(null);
    const [diagnosticLog, setDiagnosticLog] = useState<DiagnosticEntry[]>([]);
    const [diagOpen, setDiagOpen] = useState(false);
    const diagIdRef = useRef(1);
    const [activeCandidate, setActiveCandidate] = useState<ResolvedStreamCandidate | null>(null);
    const [resolvingStream, setResolvingStream] = useState(false);
    const [needsTapToPlay, setNeedsTapToPlay] = useState(false);
    const [isBuffering, setIsBuffering] = useState(false);
    const [userPaused, setUserPaused] = useState(false);
    const [hasRenderedFrame, setHasRenderedFrame] = useState(false);
    const [backgroundHandoff, setBackgroundHandoff] = useState(false);
    const candidateQueueRef = useRef<ResolvedStreamCandidate[]>([]);
    const triedCandidateKeysRef = useRef<Set<string>>(new Set());
    const resolverStepRef = useRef<0 | 1 | 2>(0);
    const fallbackInFlightRef = useRef(false);
    const shouldAutoRetryPlayRef = useRef(false);
    const loadTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const mediaReadyRef = useRef(false);
    const resolutionEpochRef = useRef(0);

    const pushDiag = useCallback((source: string, status: string, detail: string) => {
      const time = new Date().toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
      const entry: DiagnosticEntry = { id: diagIdRef.current++, time, source, status, detail };
      setDiagnosticLog((prev) => [entry, ...prev].slice(0, 24));
    }, []);

    const skippedIdsRef = useRef<Set<string>>(new Set());
    const undoneIdsRef = useRef<Set<string>>(new Set());
    const lastReportTimeRef = useRef<number>(0);
    const lastTapRef = useRef<{ time: number; side: 'left' | 'right' | null }>({
      time: 0,
      side: null,
    });
    const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const hudTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const savedSpeedBeforeHoldRef = useRef<number>(1);
    const gestureStartRef = useRef<{
      x: number;
      y: number;
      side: 'left' | 'right' | 'center';
      startVal: number;
      mode: 'none' | 'brightness' | 'volume' | 'scrub';
    } | null>(null);

    const flashHud = useCallback((text: string) => {
      setGestureHud(text);
      if (hudTimerRef.current) clearTimeout(hudTimerRef.current);
      hudTimerRef.current = setTimeout(() => setGestureHud(null), 900);
    }, []);

    // Auto-switch quality to 360p during slow hotspot connections
    useEffect(() => {
      if (settings.hotspotSaverEnabled && isHotspotSlow && !audioOnly) {
        setSelectedQuality('360p');
      }
    }, [isHotspotSlow, settings.hotspotSaverEnabled, audioOnly]);

    // Check IndexedDB for saved offline copy of this video
    useEffect(() => {
      let revokedUrl: string | null = null;
      setOfflineBlobUrl(null);
      void idbGetOfflineMedia(video.id).then((rec) => {
        if (rec?.blob) {
          const url = URL.createObjectURL(rec.blob);
          revokedUrl = url;
          setOfflineBlobUrl(url);
        }
      });
      return () => {
        if (revokedUrl) URL.revokeObjectURL(revokedUrl);
      };
    }, [video.id]);

    const activeVideoStream = useMemo(() => {
      if (offlineBlobUrl) {
        return { url: offlineBlobUrl, quality: 'Offline Saved', height: 720, mimeType: 'video/mp4' };
      }
      if (!video.videoStreams.length) return null;
      const targetHeight = parseInt(selectedQuality, 10) || 720;
      const exact = video.videoStreams.find(
        (s) =>
          s.quality.toLowerCase().includes(selectedQuality.toLowerCase()) ||
          s.height === targetHeight
      );
      if (exact) return exact;
      const withUrl = video.videoStreams.filter((s) => Boolean(s.url));
      if (!withUrl.length) return video.videoStreams[0];
      return [...withUrl].sort(
        (a, b) =>
          Math.abs((a.height || 360) - targetHeight) -
          Math.abs((b.height || 360) - targetHeight)
      )[0];
    }, [offlineBlobUrl, video.videoStreams, selectedQuality]);

    const activeAudioStream = useMemo(() => {
      if (offlineBlobUrl) {
        return { url: offlineBlobUrl, quality: 'Offline Audio', bitrate: 160000, mimeType: 'audio/mp4', audioOnly: true };
      }
      if (!video.audioStreams.length) return null;
      if (settings.batterySaverMode) {
        return [...video.audioStreams].sort(
          (a, b) => (a.bitrate || 64000) - (b.bitrate || 64000)
        )[0];
      }
      return video.audioStreams[0];
    }, [offlineBlobUrl, video.audioStreams, settings.batterySaverMode]);

    const activeInstanceIsExternal = false;

    const effectiveAudioMode = audioOnly || backgroundHandoff;
    const preferHeight = parseInt(selectedQuality, 10) || (isHotspotSlow ? 360 : 720);

    const resolvedVideoSrc =
      offlineBlobUrl ||
      (activeCandidate?.videoUrl && isAllowedPlayableStreamUrl(activeCandidate.videoUrl)
        ? activeCandidate.videoUrl
        : null) ||
      (!activeInstanceIsExternal && activeVideoStream?.url && isAllowedPlayableStreamUrl(activeVideoStream.url)
        ? activeVideoStream.url
        : '');

    const resolvedAudioSrc =
      offlineBlobUrl ||
      (activeCandidate?.videoUrl && isAllowedPlayableStreamUrl(activeCandidate.videoUrl)
        ? activeCandidate.videoUrl
        : null) ||
      (!activeInstanceIsExternal && activeAudioStream?.url && isAllowedPlayableStreamUrl(activeAudioStream.url)
        ? activeAudioStream.url
        : '');

    const activeSyncedAudioUrl =
      !effectiveAudioMode &&
      !offlineBlobUrl &&
      activeCandidate?.audioUrl &&
      isAllowedPlayableStreamUrl(activeCandidate.audioUrl)
        ? activeCandidate.audioUrl
        : '';

    const activeMediaSrc = effectiveAudioMode ? resolvedAudioSrc : resolvedVideoSrc;
    const isPreviewMode = !activeMediaSrc;

    const clearPipeLoadTimer = useCallback(() => {
      if (loadTimeoutRef.current) {
        clearTimeout(loadTimeoutRef.current);
        loadTimeoutRef.current = null;
      }
    }, []);

    const makeCandidateKey = (c: ResolvedStreamCandidate) => `${c.videoUrl}|${c.audioUrl || ''}`;

    const takeNextQueuedCandidate = useCallback((): ResolvedStreamCandidate | null => {
      while (candidateQueueRef.current.length > 0) {
        const next = candidateQueueRef.current.shift()!;
        const key = makeCandidateKey(next);
        if (triedCandidateKeysRef.current.has(key)) continue;
        if (!isAllowedPlayableStreamUrl(next.videoUrl)) continue;
        if (next.audioUrl && !isAllowedPlayableStreamUrl(next.audioUrl)) continue;
        triedCandidateKeysRef.current.add(key);
        return next;
      }
      return null;
    }, []);

    // Exclusive /api/stream/:videoId primary resolver (zero dead public Piped/Invidious fallback probes)
    const tryClientProxiedFallback = useCallback(
      async (failedUrl?: string, failureReason?: string): Promise<boolean> => {
        if (fallbackInFlightRef.current || offlineBlobUrl) return false;
        clearPipeLoadTimer();
        fallbackInFlightRef.current = true;
        const epoch = resolutionEpochRef.current;

        if (failedUrl) {
          let shortLabel = failedUrl;
          try {
            shortLabel = new URL(failedUrl, window.location.origin).hostname;
          } catch {
            // keep raw
          }
          pushDiag(shortLabel, 'FAIL', failureReason || 'Stream load failed');
          triedCandidateKeysRef.current.add(`${failedUrl}|`);
        }

        try {
          if (resolverStepRef.current < 1) {
            resolverStepRef.current = 1;
            const backendStreamUrl = effectiveAudioMode
              ? `/api/stream/${encodeURIComponent(video.id)}?audioOnly=1&quality=high`
              : `/api/stream/${encodeURIComponent(video.id)}?quality=${encodeURIComponent(selectedQuality)}`;

            if (epoch !== resolutionEpochRef.current) return false;
            if (!triedCandidateKeysRef.current.has(`${backendStreamUrl}|`)) {
              triedCandidateKeysRef.current.add(`${backendStreamUrl}|`);
              mediaReadyRef.current = false;
              pushDiag('Backend /api/stream', 'TRY', 'yt-dlp HTTP 206 Range Proxy');
              setActiveCandidate({
                videoUrl: backendStreamUrl,
                label: 'Backend /api/stream',
                source: 'backend-stream',
                isRawMediaCdn: false,
              });
              setMediaError(null);
              return true;
            }
          }
        } finally {
          if (epoch === resolutionEpochRef.current) {
            setResolvingStream(false);
          }
          fallbackInFlightRef.current = false;
        }
        return false;
      },
      [
        clearPipeLoadTimer,
        effectiveAudioMode,
        offlineBlobUrl,
        pushDiag,
        selectedQuality,
        video.id,
      ]
    );

    const getActiveEl = useCallback((): HTMLMediaElement | null => {
      if (isPreviewMode) return null;
      return effectiveAudioMode ? audioRef.current : videoRef.current;
    }, [effectiveAudioMode, isPreviewMode]);

    // Attach Web Audio API Studio FX ONLY when user enables a non-default FX preset/boost
    // AND the active stream is same-origin/CORS-safe (prevents iPad Safari 0:00 freeze on direct cross-origin video!)
    const isAudioFxRequested =
      audioFx.preset !== 'flat' || audioFx.gain > 1.01 || audioFx.compressor;

    const maybeAttachAudioFx = useCallback(
      (el: HTMLMediaElement | null) => {
        if (!el || !isAudioFxRequested) return;
        if (!isSameOriginMediaUrl(activeMediaSrc)) return;
        audioFxEngine.attachElement(el, audioFx);
      },
      [activeMediaSrc, audioFx, isAudioFxRequested]
    );

    useEffect(() => {
      if (!isAudioFxRequested) return;
      maybeAttachAudioFx(getActiveEl());
    }, [getActiveEl, isAudioFxRequested, maybeAttachAudioFx, video.id]);

    // Reset state when switching videos or selected server instance
    useEffect(() => {
      resolutionEpochRef.current += 1;
      clearPipeLoadTimer();
      skippedIdsRef.current.clear();
      undoneIdsRef.current.clear();
      setSkipToast(null);
      setMediaError(null);
      setDiagnosticLog([]);
      setDiagOpen(false);
      setActiveCandidate(null);
      setResolvingStream(false);
      setNeedsTapToPlay(false);
      setIsBuffering(false);
      setUserPaused(false);
      setHasRenderedFrame(false);
      candidateQueueRef.current = [];
      triedCandidateKeysRef.current.clear();
      resolverStepRef.current = 0;
      fallbackInFlightRef.current = false;
      mediaReadyRef.current = false;
      shouldAutoRetryPlayRef.current = false;
      setDuration(video.duration || 0);
      setCurrentTime(initialProgress);
      lastReportTimeRef.current = initialProgress;
      setLoopA(null);
      setLoopB(null);
      setPlaying(false);
    }, [
      clearPipeLoadTimer,
      video.id,
      video.duration,
      initialProgress,
      settings.activeInstanceUrl,
      settings.customInstanceUrl,
      effectiveAudioMode,
    ]);

    // Kick off client-side residential racing extractor immediately when an external instance is active
    useEffect(() => {
      if (offlineBlobUrl || !activeInstanceIsExternal || activeCandidate || resolvingStream) return;
      if (resolverStepRef.current !== 0) return;
      void tryClientProxiedFallback().then((found) => {
        if (!found) {
          setMediaError(
            'Could not find a playable stream from Piped, Invidious, or /api/stream on this network. Open Diagnostic Log for exact statuses.'
          );
        }
      });
    }, [activeCandidate, activeInstanceIsExternal, offlineBlobUrl, resolvingStream, tryClientProxiedFallback]);

    // Auto-load & sync adaptive audio whenever activeCandidate advances across direct proxy pipes
    useEffect(() => {
      if (!activeCandidate) return;
      const el = getActiveEl();
      if (el) {
        el.load();
        if (shouldAutoRetryPlayRef.current) {
          el.play()
            .then(() => {
              setNeedsTapToPlay(false);
            })
            .catch((err: unknown) => {
              const name = err && typeof err === 'object' && 'name' in err ? String((err as { name?: unknown }).name) : '';
              if (name === 'NotAllowedError' || el.paused) {
                setPlaying(false);
                setNeedsTapToPlay(true);
              }
            });
        }
      }
      if (!effectiveAudioMode && activeCandidate.audioUrl && syncedAudioRef.current) {
        syncedAudioRef.current.load();
        if (shouldAutoRetryPlayRef.current) {
          void syncedAudioRef.current.play().catch(() => {});
        }
      }
    }, [activeCandidate, effectiveAudioMode, getActiveEl]);

    // 25-second initial loadedmetadata / canplay timeout for yt-dlp extraction on low-RAM HDD + hotspot
    useEffect(() => {
      clearPipeLoadTimer();
      if (!activeMediaSrc || offlineBlobUrl || mediaReadyRef.current) return;

      loadTimeoutRef.current = setTimeout(() => {
        if (mediaReadyRef.current) return;
        setMediaError(
          `Stream extraction timed out after ${PIPE_LOAD_TIMEOUT_MS / 1000}s. Tap Retry or open Diagnostic Log.`
        );
      }, PIPE_LOAD_TIMEOUT_MS);

      return clearPipeLoadTimer;
    }, [activeMediaSrc, clearPipeLoadTimer, offlineBlobUrl]);

    // Seek helper (keeps synced adaptive M4A audio locked to video timestamp)
    const seekTo = useCallback(
      (targetSeconds: number) => {
        const clamped = Math.max(
          0,
          Math.min(duration || video.duration || targetSeconds, targetSeconds)
        );
        const el = getActiveEl();
        if (el) el.currentTime = clamped;
        if (!effectiveAudioMode && syncedAudioRef.current) {
          syncedAudioRef.current.currentTime = clamped;
        }
        setCurrentTime(clamped);
        lastReportTimeRef.current = clamped;
      },
      [duration, effectiveAudioMode, getActiveEl, video.duration]
    );

    useImperativeHandle(
      ref,
      () => ({
        seekTo,
        seekRelative: (deltaSeconds: number) => seekTo(currentTime + deltaSeconds),
        play: () => {
          shouldAutoRetryPlayRef.current = true;
          const el = getActiveEl();
          if (el) {
            maybeAttachAudioFx(el);
            el.play()
              .then(() => {
                if (!effectiveAudioMode && syncedAudioRef.current) {
                  syncedAudioRef.current.currentTime = el.currentTime;
                  void syncedAudioRef.current.play().catch(() => {});
                }
                setPlaying(true);
                setNeedsTapToPlay(false);
                onPlayStateChange?.(true);
              })
              .catch(() => {
                setPlaying(false);
                setNeedsTapToPlay(true);
                onPlayStateChange?.(false);
              });
          } else {
            setNeedsTapToPlay(true);
          }
        },
        pause: () => {
          shouldAutoRetryPlayRef.current = false;
          const el = getActiveEl();
          if (el) el.pause();
          if (syncedAudioRef.current) syncedAudioRef.current.pause();
          setPlaying(false);
          onPlayStateChange?.(false);
        },
        togglePlay: () => {
          const el = getActiveEl();
          if (el) {
            if (el.paused) {
              shouldAutoRetryPlayRef.current = true;
              maybeAttachAudioFx(el);
              el.play()
                .then(() => {
                  if (!effectiveAudioMode && syncedAudioRef.current) {
                    syncedAudioRef.current.currentTime = el.currentTime;
                    void syncedAudioRef.current.play().catch(() => {});
                  }
                  setPlaying(true);
                  setNeedsTapToPlay(false);
                  onPlayStateChange?.(true);
                })
                .catch(() => {
                  setPlaying(false);
                  setNeedsTapToPlay(true);
                  onPlayStateChange?.(false);
                });
            } else {
              shouldAutoRetryPlayRef.current = false;
              el.pause();
              if (syncedAudioRef.current) syncedAudioRef.current.pause();
              setPlaying(false);
              onPlayStateChange?.(false);
            }
          } else {
            setPlaying((p) => {
              onPlayStateChange?.(!p);
              return !p;
            });
          }
        },
        setSpeed: (rate: number) => {
          const clamped = Math.max(0.5, Math.min(3, rate));
          setSpeed(clamped);
          const el = getActiveEl();
          if (el) el.playbackRate = clamped;
          if (syncedAudioRef.current) syncedAudioRef.current.playbackRate = clamped;
        },
        setQuality: (quality: string) => {
          const normalized = quality.toLowerCase().includes('p') ? quality : `${quality}p`;
          setSelectedQuality(normalized);
        },
        setSleepTimer: (minutes: number | null) => {
          setSleepOption(minutes && minutes > 0 ? minutes : null);
        },
        getCurrentTime: () => currentTime,
        isPlaying: () => playing,
      }),
      [currentTime, effectiveAudioMode, getActiveEl, maybeAttachAudioFx, onPlayStateChange, playing, seekTo]
    );

    // Sync playback speed & mute/volume onto active HTMLMediaElement (and synced adaptive audio track)
    useEffect(() => {
      const el = getActiveEl();
      if (!el) return;
      const rate = holdSpeedActive ? 2 : speed;
      el.playbackRate = rate;
      el.muted = muted;
      // Keep element volume at 1.0 when boosting > 100% via Web Audio GainNode
      el.volume = Math.min(1, volume);
      if (!effectiveAudioMode && syncedAudioRef.current) {
        syncedAudioRef.current.playbackRate = rate;
        syncedAudioRef.current.muted = muted;
        syncedAudioRef.current.volume = Math.min(1, volume);
      }
    }, [speed, holdSpeedActive, muted, volume, getActiveEl, effectiveAudioMode, activeSyncedAudioUrl]);

    // True Background Playback handoff on visibilitychange (saves battery/data when screen is locked!)
    useEffect(() => {
      const onVisibility = () => {
        if (audioOnly) return;
        if (document.visibilityState === 'hidden' && playing) {
          const t = videoRef.current?.currentTime ?? currentTime;
          setBackgroundHandoff(true);
          setTimeout(() => {
            if (audioRef.current) {
              audioRef.current.currentTime = t;
              audioRef.current.playbackRate = speed;
              void audioRef.current.play().catch(() => {});
            }
          }, 40);
        } else if (document.visibilityState === 'visible' && backgroundHandoff) {
          const t = audioRef.current?.currentTime ?? currentTime;
          const wasPlaying = playing;
          setBackgroundHandoff(false);
          setTimeout(() => {
            if (videoRef.current) {
              videoRef.current.currentTime = t;
              videoRef.current.playbackRate = speed;
              if (wasPlaying) void videoRef.current.play().catch(() => {});
            }
          }, 40);
        }
      };
      document.addEventListener('visibilitychange', onVisibility);
      return () => document.removeEventListener('visibilitychange', onVisibility);
    }, [audioOnly, backgroundHandoff, currentTime, playing, speed]);

    // Full MediaSession lock-screen artwork & controls
    useEffect(() => {
      if (!('mediaSession' in navigator)) return;
      try {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: video.cleanTitle || video.title,
          artist: video.channelName,
          album: 'PipeStream AI',
          artwork: video.thumbnail
            ? [{ src: video.thumbnail, sizes: '512x512', type: 'image/jpeg' }]
            : [],
        });

        navigator.mediaSession.setActionHandler('play', () => {
          const el = getActiveEl();
          if (el) void el.play();
          setPlaying(true);
        });
        navigator.mediaSession.setActionHandler('pause', () => {
          const el = getActiveEl();
          if (el) el.pause();
          setPlaying(false);
        });
        navigator.mediaSession.setActionHandler('seekbackward', () => seekTo(currentTime - 10));
        navigator.mediaSession.setActionHandler('seekforward', () => seekTo(currentTime + 10));
        if (onPrev) navigator.mediaSession.setActionHandler('previoustrack', onPrev);
        if (onNext) navigator.mediaSession.setActionHandler('nexttrack', onNext);
      } catch {
        // Ignore unsupported browsers
      }
    }, [video, currentTime, getActiveEl, seekTo, onNext, onPrev]);

    // SponsorBlock check + A-B Loop enforcement
    const evaluatePlaybackRules = useCallback(
      (timeNow: number) => {
        if (loopA !== null && loopB !== null && loopB > loopA + 1 && timeNow >= loopB) {
          seekTo(loopA);
          return;
        }
        if (!settings.sponsorBlockEnabled || !sponsorSegments.length) return;
        const match = findActiveSkipSegment(
          timeNow,
          sponsorSegments,
          settings.sponsorCategories,
          skippedIdsRef.current,
          undoneIdsRef.current
        );
        if (match) {
          skippedIdsRef.current.add(match.uuid);
          const destination = Math.min(
            duration || video.duration || match.segment[1],
            match.segment[1]
          );
          seekTo(destination);
          setSkipToast({ segment: match, fromTime: timeNow });
        }
      },
      [
        duration,
        loopA,
        loopB,
        seekTo,
        settings.sponsorBlockEnabled,
        settings.sponsorCategories,
        sponsorSegments,
        video.duration,
      ]
    );

    useEffect(() => {
      if (!skipToast) return;
      const t = setTimeout(() => setSkipToast(null), 6000);
      return () => clearTimeout(t);
    }, [skipToast]);

    // Sleep timer countdown
    useEffect(() => {
      if (typeof sleepOption !== 'number') {
        setSleepRemainingSec(null);
        return;
      }
      setSleepRemainingSec(sleepOption * 60);
      const timer = setInterval(() => {
        setSleepRemainingSec((prev) => {
          if (prev === null) return null;
          if (prev <= 1) {
            const el = getActiveEl();
            if (el) el.pause();
            setPlaying(false);
            onPlayStateChange?.(false);
            setSleepOption(null);
            return null;
          }
          return prev - 1;
        });
      }, 1000);
      return () => clearInterval(timer);
    }, [sleepOption, getActiveEl, onPlayStateChange]);

    // Fullscreen sync
    useEffect(() => {
      const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
      document.addEventListener('fullscreenchange', onFsChange);
      return () => document.removeEventListener('fullscreenchange', onFsChange);
    }, []);

    // Parse transcript lines for live Hindi / Hinglish translated captions
    const parsedTranscriptLines = useMemo(() => {
      if (!video.transcript) return [];
      const out: Array<{ time: number; text: string }> = [];
      for (const raw of video.transcript.split('\n')) {
        const m = raw.match(/^\[(\d{1,2}):(\d{2})\]\s*(.+)$/);
        if (m) out.push({ time: Number(m[1]) * 60 + Number(m[2]), text: m[3].trim() });
      }
      return out;
    }, [video.transcript]);

    // Translate captions into Hindi / Hinglish on demand via server Gemini API
    useEffect(() => {
      if (captionStyle.mode !== 'hindi' && captionStyle.mode !== 'hinglish') return;
      const cacheKey = `${video.id}:${captionStyle.mode}`;
      if (translatedMap[cacheKey] || parsedTranscriptLines.length === 0) return;

      let active = true;
      setTranslating(true);
      fetch('/api/ai/translate-captions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          target: captionStyle.mode,
          lines: parsedTranscriptLines.slice(0, 50).map((l) => l.text),
        }),
      })
        .then((r) => r.json())
        .then((d: { lines?: string[] }) => {
          if (active && Array.isArray(d.lines) && d.lines.length > 0) {
            setTranslatedMap((prev) => ({ ...prev, [cacheKey]: d.lines! }));
          }
        })
        .catch(() => {})
        .finally(() => {
          if (active) setTranslating(false);
        });
      return () => {
        active = false;
      };
    }, [captionStyle.mode, parsedTranscriptLines, translatedMap, video.id]);

    const activeCaptionText = useMemo(() => {
      if (captionStyle.mode === 'off' || parsedTranscriptLines.length === 0) return null;
      let idx = -1;
      for (let i = 0; i < parsedTranscriptLines.length; i++) {
        if (parsedTranscriptLines[i].time <= currentTime) idx = i;
        else break;
      }
      if (idx < 0) return null;
      if (captionStyle.mode === 'hindi' || captionStyle.mode === 'hinglish') {
        const translated = translatedMap[`${video.id}:${captionStyle.mode}`];
        if (translated && translated[idx]) return translated[idx];
      }
      return parsedTranscriptLines[idx].text;
    }, [captionStyle.mode, parsedTranscriptLines, currentTime, translatedMap, video.id]);

    const handleAudioOnlySwitch = () => {
      const savedTime = currentTime;
      const wasPlaying = playing;
      onToggleAudioOnly();
      setTimeout(() => {
        const nextEl = !audioOnly ? audioRef.current : videoRef.current;
        if (nextEl) {
          nextEl.currentTime = savedTime;
          if (wasPlaying) void nextEl.play().catch(() => {});
        }
      }, 80);
    };

    const togglePlay = useCallback(() => {
      const el = getActiveEl();
      if (!el) return;
      if (el.paused) {
        shouldAutoRetryPlayRef.current = true;
        setUserPaused(false);
        maybeAttachAudioFx(el);
        el.play()
          .then(() => {
            if (!effectiveAudioMode && syncedAudioRef.current) {
              syncedAudioRef.current.currentTime = el.currentTime;
              void syncedAudioRef.current.play().catch(() => {});
            }
            setPlaying(true);
            setNeedsTapToPlay(false);
            onPlayStateChange?.(true);
          })
          .catch(() => {
            // iPad Safari blocks async autoplay with NotAllowedError; keep Tap to Play + controls visible
            setPlaying(false);
            setNeedsTapToPlay(true);
            onPlayStateChange?.(false);
          });
      } else {
        shouldAutoRetryPlayRef.current = false;
        setUserPaused(true);
        el.pause();
        if (syncedAudioRef.current) syncedAudioRef.current.pause();
        setPlaying(false);
        onPlayStateChange?.(false);
      }
    }, [effectiveAudioMode, getActiveEl, maybeAttachAudioFx, onPlayStateChange]);

    // PipePipe Touch Gestures: brightness (left swipe), volume/boost (right swipe), horizontal scrub, long-press 2x
    const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
      if (touchLocked || audioOnly) return;
      const rect = e.currentTarget.getBoundingClientRect();
      const relX = (e.clientX - rect.left) / rect.width;
      const side: 'left' | 'right' | 'center' = relX < 0.33 ? 'left' : relX > 0.67 ? 'right' : 'center';

      gestureStartRef.current = {
        x: e.clientX,
        y: e.clientY,
        side,
        startVal: side === 'left' ? brightness : audioFx.gain,
        mode: 'none',
      };

      // Long-press hold -> instant 2x Speed while holding!
      if (holdTimerRef.current) clearTimeout(holdTimerRef.current);
      holdTimerRef.current = setTimeout(() => {
        savedSpeedBeforeHoldRef.current = speed;
        setHoldSpeedActive(true);
        flashHud('2x Speed (Hold)');
      }, 420);
    };

    const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
      const g = gestureStartRef.current;
      if (!g || touchLocked || audioOnly) return;
      const dx = e.clientX - g.x;
      const dy = g.y - e.clientY; // positive = swipe up

      if (Math.abs(dx) > 12 || Math.abs(dy) > 12) {
        if (holdTimerRef.current) {
          clearTimeout(holdTimerRef.current);
          holdTimerRef.current = null;
        }
      }

      if (g.mode === 'none') {
        if (Math.abs(dy) > 18 && Math.abs(dy) > Math.abs(dx)) {
          g.mode = g.side === 'left' ? 'brightness' : 'volume';
        } else if (Math.abs(dx) > 22 && Math.abs(dx) > Math.abs(dy)) {
          g.mode = 'scrub';
        }
      }

      if (g.mode === 'brightness') {
        const next = Math.max(0.25, Math.min(1.4, g.startVal + dy / 220));
        setBrightness(next);
        flashHud(`Brightness ${Math.round(next * 100)}%`);
      } else if (g.mode === 'volume') {
        const nextGain = Math.max(0, Math.min(2.0, g.startVal + dy / 180));
        setAudioFx((prev) => ({ ...prev, gain: nextGain }));
        setVolume(Math.min(1, nextGain));
        setMuted(nextGain === 0);
        flashHud(`Volume ${Math.round(nextGain * 100)}%`);
      } else if (g.mode === 'scrub') {
        const deltaSec = Math.round(dx / 6);
        flashHud(`${deltaSec >= 0 ? '+' : ''}${deltaSec}s`);
      }
    };

    const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
      if (holdTimerRef.current) {
        clearTimeout(holdTimerRef.current);
        holdTimerRef.current = null;
      }
      if (holdSpeedActive) {
        setHoldSpeedActive(false);
        const el = getActiveEl();
        if (el) el.playbackRate = savedSpeedBeforeHoldRef.current;
        gestureStartRef.current = null;
        return;
      }

      const g = gestureStartRef.current;
      gestureStartRef.current = null;
      if (!g || touchLocked || audioOnly) return;

      if (g.mode === 'scrub') {
        const deltaSec = Math.round((e.clientX - g.x) / 6);
        seekTo(currentTime + deltaSec);
        return;
      }
      if (g.mode !== 'none') return;

      // Tap / double-tap detection
      setShowControls(true);
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
      if (playing) {
        hideTimerRef.current = setTimeout(() => setShowControls(false), 3200);
      }

      if (g.side === 'center') {
        togglePlay();
        return;
      }
      const now = Date.now();
      if (lastTapRef.current.side === g.side && now - lastTapRef.current.time < 320) {
        const delta = g.side === 'left' ? -10 : 10;
        seekTo(currentTime + delta);
        setSeekFeedback(g.side === 'left' ? 'back' : 'forward');
        setTimeout(() => setSeekFeedback(null), 520);
        lastTapRef.current = { time: 0, side: null };
      } else {
        lastTapRef.current = { time: now, side: g.side };
      }
    };

    const handlePiP = async () => {
      const vid = videoRef.current;
      if (!vid || audioOnly) return;
      try {
        if (document.pictureInPictureElement) await document.exitPictureInPicture();
        else if (document.pictureInPictureEnabled) await vid.requestPictureInPicture();
      } catch {
        // ignore
      }
    };

    const handleFullscreen = async () => {
      const el = containerRef.current;
      if (!el) return;
      try {
        if (document.fullscreenElement) await document.exitFullscreen();
        else await el.requestFullscreen();
      } catch {
        // ignore
      }
    };

    const handleAbLoopClick = () => {
      if (loopA === null) {
        setLoopA(currentTime);
        flashHud(`Loop A: ${formatTimestamp(currentTime)}`);
      } else if (loopB === null) {
        if (currentTime > loopA + 1) {
          setLoopB(currentTime);
          flashHud(`Loop A–B Active`);
        } else {
          setLoopA(null);
        }
      } else {
        setLoopA(null);
        setLoopB(null);
        flashHud('A-B Loop Cleared');
      }
    };

    const cycleFitMode = () => {
      setFitMode((m) => {
        const next = m === 'contain' ? 'cover' : m === 'cover' ? 'zoom' : 'contain';
        flashHud(next === 'contain' ? 'Fit' : next === 'cover' ? 'Fill' : 'Zoom');
        return next;
      });
    };

    const effectiveDuration = Math.max(duration || video.duration || 1, 1);
    const progressPercent = Math.min(100, (currentTime / effectiveDuration) * 100);
    const captionFontClass =
      captionStyle.fontSize === 'lg'
        ? 'text-base sm:text-lg'
        : captionStyle.fontSize === 'sm'
          ? 'text-[11px] sm:text-xs'
          : 'text-xs sm:text-sm';

    return (
      <div
        ref={containerRef}
        className={`relative w-full overflow-hidden rounded-2xl border border-[#1E2636] bg-[#04060A] select-none ${
          audioOnly ? 'flex flex-col justify-between min-h-[220px] sm:min-h-[260px]' : 'aspect-video'
        }`}
        onMouseMove={() => {
          if (touchLocked) return;
          setShowControls(true);
          if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
          if (playing && hasRenderedFrame && !needsTapToPlay && !resolvingStream && !openMenu) {
            hideTimerRef.current = setTimeout(() => setShowControls(false), 3000);
          }
        }}
        data-testid="media-player"
        data-audio-only={audioOnly ? 'true' : 'false'}
        data-audio-gain={audioFx.gain.toFixed(2)}
      >
        {/* Native HTML5 Video Element (Strict Safari H.264/HLS, Zero-YouTube Privacy Lock, NO crossOrigin) */}
        {!effectiveAudioMode && resolvedVideoSrc && (
          <video
            ref={videoRef}
            src={resolvedVideoSrc}
            playsInline
            preload={isHotspotSlow && settings.hotspotSaverEnabled ? 'none' : 'metadata'}
            {...({
              referrerPolicy: 'no-referrer',
              'webkit-playsinline': 'true',
            } as Record<string, string>)}
            style={{
              filter: `brightness(${brightness})`,
              transform: fitMode === 'zoom' ? 'scale(1.18)' : undefined,
            }}
            className={`relative z-0 h-full w-full bg-black opacity-100 visible ${fitMode === 'cover' ? 'object-cover' : 'object-contain'}`}
            onLoadedMetadata={(e) => {
              mediaReadyRef.current = true;
              clearPipeLoadTimer();
              const vid = e.currentTarget;
              if (Number.isFinite(vid.duration) && vid.duration > 0) setDuration(vid.duration);
              if (initialProgress > 0 && Number.isFinite(vid.duration) && initialProgress < vid.duration - 5) {
                vid.currentTime = initialProgress;
                if (syncedAudioRef.current) syncedAudioRef.current.currentTime = initialProgress;
              }
              vid.playbackRate = speed;
              maybeAttachAudioFx(vid);
            }}
            onLoadedData={() => {
              mediaReadyRef.current = true;
              clearPipeLoadTimer();
              setHasRenderedFrame(true);
            }}
            onCanPlay={() => {
              mediaReadyRef.current = true;
              setIsBuffering(false);
              clearPipeLoadTimer();
            }}
            onWaiting={() => {
              setIsBuffering(true);
            }}
            onStalled={() => {
              setIsBuffering(true);
            }}
            onPlaying={() => {
              mediaReadyRef.current = true;
              setIsBuffering(false);
              setUserPaused(false);
              clearPipeLoadTimer();
              setPlaying(true);
              setNeedsTapToPlay(false);
              setHasRenderedFrame(true);
              onPlayStateChange?.(true);
            }}
            onTimeUpdate={(e) => {
              const t = e.currentTarget.currentTime;
              setCurrentTime(t);
              if (t > 0.05 && !hasRenderedFrame) setHasRenderedFrame(true);
              // Keep adaptive M4A audio element tightly synced with video-only MP4 stream
              if (syncedAudioRef.current && activeSyncedAudioUrl) {
                const drift = Math.abs(syncedAudioRef.current.currentTime - t);
                if (drift > 0.35) {
                  syncedAudioRef.current.currentTime = t;
                }
              }
              evaluatePlaybackRules(t);
              // Exact Timestamp Auto-Resume: save progress every 3 seconds!
              if (Math.abs(t - lastReportTimeRef.current) >= 3) {
                const delta = Math.max(0, t - lastReportTimeRef.current);
                lastReportTimeRef.current = t;
                onProgress(t, delta);
              }
            }}
            onPlay={() => {
              setIsBuffering(false);
              setUserPaused(false);
              setPlaying(true);
              setNeedsTapToPlay(false);
              onPlayStateChange?.(true);
              if (syncedAudioRef.current && activeSyncedAudioUrl && syncedAudioRef.current.paused) {
                syncedAudioRef.current.currentTime = videoRef.current?.currentTime ?? currentTime;
                void syncedAudioRef.current.play().catch(() => {});
              }
            }}
            onPause={() => {
              setPlaying(false);
              setShowControls(true);
              onPlayStateChange?.(false);
              if (syncedAudioRef.current && !syncedAudioRef.current.paused) {
                syncedAudioRef.current.pause();
              }
              onProgress(currentTime, 0);
            }}
            onEnded={() => {
              setPlaying(false);
              onPlayStateChange?.(false);
              if (syncedAudioRef.current) syncedAudioRef.current.pause();
              if (sleepOption === 'end') setSleepOption(null);
              else onEnded?.();
            }}
            onError={(e) => {
              clearPipeLoadTimer();
              const reason = formatMediaElementError(e.currentTarget);
              void tryClientProxiedFallback(resolvedVideoSrc, reason).then((recovered) => {
                if (!recovered) {
                  setMediaError(
                    'All candidate streams failed on this network. Open Diagnostic Log for exact HTTP / MediaError codes.'
                  );
                }
              });
            }}
          />
        )}

        {/* Synced Adaptive M4A Audio Companion (paired with video-only MP4 from Invidious/Piped) */}
        {!effectiveAudioMode && activeSyncedAudioUrl && (
          <audio
            ref={syncedAudioRef}
            src={activeSyncedAudioUrl}
            {...({ referrerPolicy: 'no-referrer' } as Record<string, string>)}
            preload="auto"
            onLoadedMetadata={(e) => {
              if (videoRef.current) {
                e.currentTarget.currentTime = videoRef.current.currentTime;
                e.currentTarget.playbackRate = speed;
                e.currentTarget.muted = muted;
                e.currentTarget.volume = Math.min(1, volume);
                if (!videoRef.current.paused) {
                  void e.currentTarget.play().catch(() => {});
                }
              }
            }}
            onError={(e) => {
              clearPipeLoadTimer();
              const reason = `Audio: ${formatMediaElementError(e.currentTarget)}`;
              void tryClientProxiedFallback(resolvedVideoSrc, reason).then((recovered) => {
                if (!recovered) {
                  setMediaError(
                    'Adaptive audio failed across all candidate streams. Open Diagnostic Log for details.'
                  );
                }
              });
            }}
          />
        )}

        {/* Hidden or Dedicated Background Audio-Only Element (Strict Zero-YouTube Privacy Lock) */}
        {effectiveAudioMode && resolvedAudioSrc && (
          <audio
            ref={audioRef}
            src={resolvedAudioSrc}
            {...({ referrerPolicy: 'no-referrer' } as Record<string, string>)}
            preload={isHotspotSlow && settings.hotspotSaverEnabled ? 'none' : 'metadata'}
            onLoadedMetadata={(e) => {
              mediaReadyRef.current = true;
              clearPipeLoadTimer();
              if (Number.isFinite(e.currentTarget.duration)) setDuration(e.currentTarget.duration);
              if (currentTime > 0) e.currentTarget.currentTime = currentTime;
              e.currentTarget.playbackRate = speed;
              maybeAttachAudioFx(e.currentTarget);
            }}
            onLoadedData={() => {
              mediaReadyRef.current = true;
              clearPipeLoadTimer();
            }}
            onCanPlay={() => {
              mediaReadyRef.current = true;
              clearPipeLoadTimer();
            }}
            onTimeUpdate={(e) => {
              const t = e.currentTarget.currentTime;
              setCurrentTime(t);
              evaluatePlaybackRules(t);
              if (Math.abs(t - lastReportTimeRef.current) >= 3) {
                const delta = Math.max(0, t - lastReportTimeRef.current);
                lastReportTimeRef.current = t;
                onProgress(t, delta);
              }
            }}
            onEnded={() => {
              setPlaying(false);
              if (sleepOption === 'end') setSleepOption(null);
              else onEnded?.();
            }}
            onError={(e) => {
              clearPipeLoadTimer();
              const reason = formatMediaElementError(e.currentTarget);
              void tryClientProxiedFallback(resolvedAudioSrc, reason).then((recovered) => {
                if (!recovered) {
                  setMediaError(
                    'All audio streams failed on this network. Open Diagnostic Log for exact HTTP / MediaError codes.'
                  );
                }
              });
            }}
          />
        )}

        {/* Audio-Only Battery Surface */}
        {audioOnly && (
          <div className="flex flex-1 w-full items-center justify-center bg-[#07090E] px-4 pt-6 pb-4 sm:p-6">
            <div className="flex items-center gap-4 max-w-md w-full">
              {video.thumbnail && (
                <img
                  src={video.thumbnail}
                  alt={video.title}
                  referrerPolicy="no-referrer"
                  className="h-16 w-16 sm:h-24 sm:w-24 rounded-xl object-cover border border-[#1E2636] shrink-0"
                />
              )}
              <div className="text-left min-w-0 flex-1">
                <div className="inline-flex items-center gap-1.5 text-[11px] font-medium text-emerald-400">
                  <Headphones className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>Audio-Only Background Mode</span>
                </div>
                <p className="mt-1 text-sm sm:text-base font-semibold text-slate-100 line-clamp-2">
                  {video.cleanTitle || video.title}
                </p>
                <p className="mt-0.5 text-xs text-slate-400 truncate">
                  {video.channelName} · Video decoder off
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Poster thumbnail ONLY while paused & before first video frame renders (never covers playing frames) */}
        {!audioOnly && !playing && !hasRenderedFrame && video.thumbnail && (
          <img
            src={video.thumbnail}
            alt=""
            aria-hidden="true"
            referrerPolicy="no-referrer"
            className={`pointer-events-none absolute inset-0 z-[1] h-full w-full ${
              fitMode === 'cover' ? 'object-cover' : 'object-contain'
            } bg-black`}
          />
        )}

        {/* PipePipe Touch Gesture Layer */}
        {!audioOnly && (
          <div
            className="absolute inset-0 z-[2] touch-pan-y"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={() => {
              if (holdTimerRef.current) clearTimeout(holdTimerRef.current);
              setHoldSpeedActive(false);
              gestureStartRef.current = null;
            }}
          />
        )}

        {/* Large Center Glowing Tap-to-Play Overlay: ONLY on initial autoplay gate (paused && !isBuffering && currentTime === 0) or explicit user Pause */}
        {!audioOnly &&
          !mediaError &&
          !isBuffering &&
          !gestureHud &&
          !seekFeedback &&
          (() => {
            const vidEl = getActiveEl();
            const isPaused = vidEl ? vidEl.paused : !playing;
            const atStart = vidEl ? vidEl.currentTime === 0 : currentTime === 0;
            return isPaused && (userPaused || (atStart && (needsTapToPlay || !playing)));
          })() && (
          <div className="pointer-events-none absolute inset-0 z-[15] flex items-center justify-center pb-16 sm:pb-20">
            <button
              type="button"
              data-testid="center-tap-to-play"
              disabled={resolvingStream || (!mediaReadyRef.current && !hasRenderedFrame)}
              onClick={(e) => {
                e.stopPropagation();
                togglePlay();
              }}
              aria-label={resolvingStream || !mediaReadyRef.current ? 'Extracting HD Stream' : 'Tap to play video'}
              className="pointer-events-auto inline-flex flex-col items-center justify-center gap-1.5 rounded-3xl border border-sky-400/60 bg-black/75 px-6 py-4 text-white shadow-[0_0_40px_rgba(56,189,248,0.45)] backdrop-blur-md transition-transform active:scale-95 hover:scale-105 cursor-pointer disabled:cursor-wait disabled:opacity-90"
            >
              <span className="flex h-12 w-12 items-center justify-center rounded-full bg-sky-500 text-slate-950 shadow-[0_0_24px_rgba(56,189,248,0.85)]">
                <Play className={`h-6 w-6 fill-current ml-0.5 ${resolvingStream || !mediaReadyRef.current ? 'animate-pulse' : ''}`} />
              </span>
              <span className="text-xs font-semibold tracking-wide text-sky-100">
                {resolvingStream || (!mediaReadyRef.current && !hasRenderedFrame)
                  ? '⏳ Extracting HD Stream...'
                  : 'Tap to Play'}
              </span>
            </button>
          </div>
        )}

        {/* Live Step Status / Hotspot Data Saver indicator */}
        {resolvingStream || (activeMediaSrc && !mediaReadyRef.current && !hasRenderedFrame && !mediaError) ? (
          <div
            data-testid="stream-status-badge"
            className="pointer-events-none absolute left-3 top-3 z-20 inline-flex items-center gap-1.5 rounded-lg bg-black/80 border border-sky-500/50 px-2.5 py-1 text-[10px] font-medium text-sky-200"
          >
            <Wifi className="h-3 w-3 animate-pulse" />
            <span>⏳ Extracting HD Stream...</span>
          </div>
        ) : activeMediaSrc && (!playing || needsTapToPlay) && !isBuffering && !mediaError ? (
          <div
            data-testid="stream-status-badge"
            className="pointer-events-none absolute left-3 top-3 z-20 inline-flex items-center gap-1.5 rounded-lg bg-black/80 border border-emerald-500/50 px-2.5 py-1 text-[10px] font-medium text-emerald-200"
          >
            <span>✅ Stream Ready — Tap ▶ to Play</span>
          </div>
        ) : (
          isHotspotSlow &&
          settings.hotspotSaverEnabled && (
            <div
              data-testid="stream-status-badge"
              className="pointer-events-none absolute left-3 top-3 z-20 inline-flex items-center gap-1.5 rounded-lg bg-black/75 border border-amber-500/40 px-2.5 py-1 text-[10px] font-medium text-amber-200"
            >
              <Wifi className="h-3 w-3" />
              <span>Hotspot Saver · 360p</span>
            </div>
          )
        )}

        {/* Touch Lock Unlock Button */}
        {touchLocked && (
          <button
            type="button"
            onClick={() => setTouchLocked(false)}
            aria-label="Unlock player touch controls"
            className="absolute left-3 bottom-3 z-30 inline-flex items-center gap-1.5 rounded-xl border border-sky-500/50 bg-black/85 px-3 py-2 text-xs font-semibold text-sky-300 cursor-pointer"
          >
            <Unlock className="h-4 w-4" />
            <span>Unlock</span>
          </button>
        )}

        {/* Gesture HUD (Brightness / Volume / Scrub / 2x Hold) */}
        {gestureHud && (
          <div className="pointer-events-none absolute left-1/2 top-1/2 z-20 -translate-x-1/2 -translate-y-1/2 inline-flex items-center gap-2 rounded-2xl bg-black/80 border border-[#1E2636] px-4 py-2 text-xs font-semibold text-slate-100">
            {gestureHud.startsWith('Brightness') && <Sun className="h-4 w-4 text-amber-300" />}
            {gestureHud.startsWith('Volume') && <Volume2 className="h-4 w-4 text-sky-300" />}
            <span>{gestureHud}</span>
          </div>
        )}

        {/* Double-tap seek feedback */}
        {seekFeedback && (
          <div
            className={`pointer-events-none absolute top-1/2 -translate-y-1/2 flex flex-col items-center gap-1 rounded-full bg-black/75 px-5 py-3 text-slate-100 animate-seek-pop ${
              seekFeedback === 'back' ? 'left-[18%]' : 'right-[18%]'
            }`}
          >
            {seekFeedback === 'back' ? <RotateCcw className="h-6 w-6" /> : <RotateCw className="h-6 w-6" />}
            <span className="font-mono text-xs font-semibold">{seekFeedback === 'back' ? '-10s' : '+10s'}</span>
          </div>
        )}

        {/* Live Subtitle Overlay (Original / Hindi / Hinglish) */}
        {activeCaptionText && (
          <div className="pointer-events-none absolute inset-x-4 bottom-20 z-10 flex justify-center">
            <p
              style={{ backgroundColor: `rgba(7, 9, 14, ${captionStyle.bgOpacity})` }}
              className={`max-w-2xl rounded-lg px-3.5 py-1.5 text-center font-medium text-slate-100 leading-snug ${captionFontClass}`}
            >
              {activeCaptionText}
            </p>
          </div>
        )}

        {/* Media error banner with collapsible Diagnostic Log */}
        {mediaError && (
          <div
            data-testid="media-error-banner"
            className="absolute inset-x-4 top-4 z-20 rounded-xl border border-amber-500/40 bg-black/92 px-3.5 py-2.5 text-xs text-amber-200 space-y-2"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="space-y-1 min-w-0">
                <p>{mediaError}</p>
                {diagnosticLog.length > 0 && (
                  <button
                    type="button"
                    data-testid="toggle-diagnostic-log"
                    onClick={() => setDiagOpen((o) => !o)}
                    className="inline-flex items-center gap-1 font-mono text-[11px] font-medium text-sky-300 hover:text-sky-200 cursor-pointer"
                  >
                    <span>
                      {diagOpen ? 'Hide' : 'Show'} Diagnostic Log ({diagnosticLog.length})
                    </span>
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => setMediaError(null)}
                aria-label="Dismiss error"
                className="text-amber-200 hover:text-white cursor-pointer shrink-0"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {diagOpen && diagnosticLog.length > 0 && (
              <ul
                data-testid="diagnostic-log-list"
                className="max-h-36 overflow-y-auto rounded-lg border border-[#1E2636] bg-[#07090E] p-2 space-y-1 font-mono text-[10px]"
              >
                {diagnosticLog.map((entry) => (
                  <li key={entry.id} className="flex flex-wrap items-baseline gap-x-1.5 break-all">
                    <span className="text-slate-500">{entry.time}</span>
                    <span
                      className={
                        entry.status === 'OK'
                          ? 'text-emerald-300'
                          : entry.status.startsWith('TRY')
                            ? 'text-sky-300'
                            : 'text-amber-300'
                      }
                    >
                      [{entry.status}]
                    </span>
                    <span className="text-slate-200">{entry.source}</span>
                    <span className="text-slate-400">{entry.detail}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {/* SponsorBlock Auto-Skip Toast */}
        {skipToast && (
          <div
            role="status"
            aria-live="polite"
            className="absolute right-3 top-3 z-20 flex items-center gap-2.5 rounded-xl border border-[#1E2636] bg-[#0D111A]/95 px-3.5 py-2 text-xs text-slate-100 animate-toast-in"
          >
            <span
              className="h-2 w-2 rounded-full shrink-0"
              style={{ backgroundColor: CATEGORY_META[skipToast.segment.category].color }}
              aria-hidden="true"
            />
            <span>Skipped {CATEGORY_META[skipToast.segment.category].shortLabel}</span>
            <span aria-hidden="true" className="text-slate-600">·</span>
            <button
              type="button"
              onClick={() => {
                undoneIdsRef.current.add(skipToast.segment.uuid);
                seekTo(skipToast.fromTime);
                setSkipToast(null);
              }}
              className="inline-flex items-center gap-1 font-semibold text-sky-400 hover:text-sky-300 cursor-pointer"
            >
              <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
              Undo
            </button>
          </div>
        )}

        {/* Bottom Control Bar (NEVER auto-hide while paused, loading, or awaiting Tap to Play) */}
        {!touchLocked && (
          <div
            data-testid="player-control-bar"
            className={`z-20 px-3 pb-3 gpu-transition ${
              audioOnly
                ? 'relative w-full border-t border-[#1E2636] bg-[#0D111A]/90 pt-3 opacity-100'
                : `absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/95 via-black/75 to-transparent pt-10 ${
                    showControls || !playing || openMenu || resolvingStream || needsTapToPlay || !hasRenderedFrame
                      ? 'opacity-100 translate-y-0'
                      : 'opacity-0 translate-y-2 pointer-events-none'
                  }`
            }`}
          >
            {/* Seekbar with SponsorBlock + A-B Loop markers */}
            <div className="relative mb-2 flex h-6 items-center">
              <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-slate-700/80">
                <div className="h-full bg-sky-400" style={{ width: `${progressPercent}%` }} />
                {loopA !== null && loopB !== null && (
                  <div
                    className="absolute inset-y-0 bg-violet-400/70"
                    style={{
                      left: `${(loopA / effectiveDuration) * 100}%`,
                      width: `${Math.max(1, ((loopB - loopA) / effectiveDuration) * 100)}%`,
                    }}
                  />
                )}
                {settings.sponsorBlockEnabled &&
                  sponsorSegments.map((seg) => {
                    if (!settings.sponsorCategories[seg.category]) return null;
                    return (
                      <div
                        key={seg.uuid}
                        className="absolute inset-y-0 opacity-90"
                        style={{
                          left: `${Math.max(0, (seg.segment[0] / effectiveDuration) * 100)}%`,
                          width: `${Math.max(0.8, ((seg.segment[1] - seg.segment[0]) / effectiveDuration) * 100)}%`,
                          backgroundColor: CATEGORY_META[seg.category].color,
                        }}
                      />
                    );
                  })}
              </div>
              <input
                type="range"
                aria-label="Seek timeline"
                min={0}
                max={effectiveDuration}
                step={1}
                value={Math.min(currentTime, effectiveDuration)}
                onChange={(e) => seekTo(Number(e.target.value))}
                className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
              />
            </div>

            {/* Controls row */}
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <div className="flex items-center gap-0.5 sm:gap-1">
                <button
                  type="button"
                  onClick={togglePlay}
                  aria-label={playing ? 'Pause' : 'Play'}
                  className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-100 hover:bg-white/10 cursor-pointer"
                >
                  {playing ? <Pause className="h-5 w-5" /> : <Play className="h-5 w-5" />}
                </button>
                <button
                  type="button"
                  onClick={() => seekTo(currentTime - 10)}
                  aria-label="Rewind 10 seconds"
                  className="hidden sm:flex h-8 w-8 items-center justify-center rounded-lg text-slate-200 hover:bg-white/10 cursor-pointer"
                >
                  <RotateCcw className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => seekTo(currentTime + 10)}
                  aria-label="Forward 10 seconds"
                  className="hidden sm:flex h-8 w-8 items-center justify-center rounded-lg text-slate-200 hover:bg-white/10 cursor-pointer"
                >
                  <RotateCw className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const next = !muted;
                    setMuted(next);
                    const el = getActiveEl();
                    if (el) el.muted = next;
                  }}
                  aria-label={muted ? 'Unmute' : 'Mute'}
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-200 hover:bg-white/10 cursor-pointer"
                >
                  {muted || volume === 0 ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
                </button>
                <span className="ml-1 font-mono text-[11px] sm:text-xs tabular-nums text-slate-200 whitespace-nowrap">
                  {formatTimestamp(currentTime)} <span className="text-slate-500">/</span>{' '}
                  {formatTimestamp(effectiveDuration)}
                </span>
              </div>

              <div className="flex items-center gap-0.5 sm:gap-1">
                {/* 🎧 Audio FX (Studio EQ + 200% Booster) */}
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => {
                      audioFxEngine.resume();
                      setOpenMenu(openMenu === 'fx' ? null : 'fx');
                    }}
                    aria-label="Audio FX and 200% Volume Booster"
                    title="Audio FX & 200% Booster"
                    className={`inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs font-medium cursor-pointer whitespace-nowrap ${
                      audioFx.preset !== 'flat' || audioFx.gain > 1.01
                        ? 'bg-violet-500/25 text-violet-200 border border-violet-500/40'
                        : 'text-slate-200 hover:bg-white/10'
                    }`}
                  >
                    <Headphones className="h-3.5 w-3.5" />
                    <span className="hidden md:inline">FX</span>
                  </button>
                  {openMenu === 'fx' && (
                    <div className="absolute bottom-10 right-0 z-30 w-64 rounded-2xl border border-[#1E2636] bg-[#0D111A] p-3.5 space-y-3 shadow-2xl">
                      <div className="flex items-center justify-between text-xs font-semibold text-slate-100">
                        <span>Studio Audio FX</span>
                        <span className="font-mono text-violet-300">{Math.round(audioFx.gain * 100)}%</span>
                      </div>
                      <div className="grid grid-cols-2 gap-1.5">
                        {FX_PRESETS.map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => setAudioFx((prev) => ({ ...prev, preset: p.id }))}
                            className={`rounded-lg py-1.5 text-[11px] font-medium cursor-pointer ${
                              audioFx.preset === p.id
                                ? 'bg-violet-500 text-[#07090E] font-semibold'
                                : 'border border-[#1E2636] bg-[#07090E] text-slate-300 hover:text-white'
                            }`}
                          >
                            {p.label}
                          </button>
                        ))}
                      </div>
                      <div className="space-y-1">
                        <label htmlFor="audio-boost-slider" className="flex justify-between text-[11px] text-slate-400">
                          <span>Loudness Boost</span>
                          <span className="font-mono text-slate-200">{Math.round(audioFx.gain * 100)}%</span>
                        </label>
                        <input
                          id="audio-boost-slider"
                          type="range"
                          min={0.5}
                          max={2.0}
                          step={0.05}
                          value={audioFx.gain}
                          onChange={(e) => {
                            const g = Number(e.target.value);
                            setAudioFx((prev) => ({ ...prev, gain: g }));
                            setVolume(Math.min(1, g));
                          }}
                          className="w-full accent-violet-400 cursor-pointer"
                        />
                      </div>
                      <label className="flex items-center justify-between text-[11px] text-slate-300 cursor-pointer">
                        <span>Anti-distortion normalizer</span>
                        <input
                          type="checkbox"
                          checked={audioFx.compressor}
                          onChange={(e) => setAudioFx((prev) => ({ ...prev, compressor: e.target.checked }))}
                          className="accent-violet-400"
                        />
                      </label>
                    </div>
                  )}
                </div>

                {/* Audio-only toggle */}
                <button
                  type="button"
                  onClick={handleAudioOnlySwitch}
                  aria-label={audioOnly ? 'Switch back to video mode' : 'Switch to Audio-Only mode'}
                  className={`inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs font-medium cursor-pointer ${
                    audioOnly ? 'bg-emerald-500/20 text-emerald-300' : 'text-slate-200 hover:bg-white/10'
                  }`}
                >
                  {audioOnly ? <Video className="h-3.5 w-3.5" /> : <Headphones className="h-3.5 w-3.5" />}
                  <span className="hidden lg:inline">{audioOnly ? 'Video' : 'Audio'}</span>
                </button>

                {/* Live Hindi & Hinglish CC / Translate */}
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setOpenMenu(openMenu === 'cc' ? null : 'cc')}
                    aria-label="Captions and Hindi translation"
                    className={`flex h-8 w-8 items-center justify-center rounded-lg cursor-pointer ${
                      captionStyle.mode !== 'off' ? 'text-sky-400 bg-sky-500/15' : 'text-slate-200 hover:bg-white/10'
                    }`}
                  >
                    <Subtitles className="h-4 w-4" />
                  </button>
                  {openMenu === 'cc' && (
                    <div className="absolute bottom-10 right-0 z-30 w-56 rounded-2xl border border-[#1E2636] bg-[#0D111A] p-3 space-y-2.5 shadow-2xl">
                      <p className="text-xs font-semibold text-slate-100">CC / Live Translate</p>
                      <div className="grid grid-cols-2 gap-1.5">
                        {([
                          ['off', 'Off'],
                          ['original', 'English'],
                          ['hindi', '🇮🇳 Hindi'],
                          ['hinglish', 'Hinglish'],
                        ] as const).map(([id, label]) => (
                          <button
                            key={id}
                            type="button"
                            onClick={() => setCaptionStyle((prev) => ({ ...prev, mode: id }))}
                            className={`rounded-lg py-1.5 text-[11px] font-medium cursor-pointer ${
                              captionStyle.mode === id
                                ? 'bg-sky-500 text-[#07090E] font-semibold'
                                : 'border border-[#1E2636] bg-[#07090E] text-slate-300'
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                      {translating && <p className="text-[10px] text-sky-400">Translating captions…</p>}
                      <div className="flex items-center justify-between text-[11px] text-slate-400">
                        <span>Size</span>
                        <div className="flex gap-1">
                          {(['sm', 'md', 'lg'] as const).map((sz) => (
                            <button
                              key={sz}
                              type="button"
                              onClick={() => setCaptionStyle((p) => ({ ...p, fontSize: sz }))}
                              className={`rounded px-2 py-0.5 uppercase cursor-pointer ${
                                captionStyle.fontSize === sz ? 'bg-sky-500/20 text-sky-300' : 'text-slate-400'
                              }`}
                            >
                              {sz}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {/* A-B Loop */}
                <button
                  type="button"
                  onClick={handleAbLoopClick}
                  aria-label="A-B Loop Repeat"
                  title="A-B Loop Repeat"
                  className={`hidden md:flex h-8 items-center gap-0.5 rounded-lg px-1.5 text-[11px] cursor-pointer ${
                    loopA !== null ? 'bg-violet-500/20 text-violet-300' : 'text-slate-300 hover:bg-white/10'
                  }`}
                >
                  <Repeat className="h-3.5 w-3.5" />
                  {loopA !== null && <span className="font-mono">{loopB !== null ? 'AB' : 'A'}</span>}
                </button>

                {/* Fit/Fill/Zoom */}
                {!audioOnly && (
                  <button
                    type="button"
                    onClick={cycleFitMode}
                    aria-label="Toggle Fit Fill Zoom"
                    title="Fit / Fill / Zoom"
                    className="hidden md:flex h-8 w-8 items-center justify-center rounded-lg text-slate-300 hover:bg-white/10 cursor-pointer"
                  >
                    <ZoomIn className="h-3.5 w-3.5" />
                  </button>
                )}

                {/* Speed */}
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setOpenMenu(openMenu === 'speed' ? null : 'speed')}
                    aria-label="Playback speed"
                    className="flex h-8 min-w-[38px] items-center justify-center rounded-lg px-1.5 font-mono text-[11px] font-medium text-slate-200 hover:bg-white/10 cursor-pointer"
                  >
                    {holdSpeedActive ? '2x' : `${speed}x`}
                  </button>
                  {openMenu === 'speed' && (
                    <div className="absolute bottom-10 right-0 z-30 w-24 rounded-xl border border-[#1E2636] bg-[#0D111A] p-1">
                      {SPEED_OPTIONS.map((opt) => (
                        <button
                          key={opt}
                          type="button"
                          onClick={() => {
                            setSpeed(opt);
                            setOpenMenu(null);
                          }}
                          className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 font-mono text-xs cursor-pointer ${
                            speed === opt ? 'bg-sky-500/20 text-sky-300' : 'text-slate-300 hover:bg-[#131926]'
                          }`}
                        >
                          <span>{opt}x</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Quality */}
                {!audioOnly && (
                  <div className="relative">
                    <button
                      type="button"
                      onClick={() => setOpenMenu(openMenu === 'quality' ? null : 'quality')}
                      aria-label="Video quality"
                      className="inline-flex h-8 items-center gap-1 rounded-lg px-1.5 text-[11px] font-mono text-slate-200 hover:bg-white/10 cursor-pointer"
                    >
                      <SlidersHorizontal className="h-3.5 w-3.5" />
                      <span className="hidden sm:inline">{parseInt(selectedQuality, 10) || 'Auto'}p</span>
                    </button>
                    {openMenu === 'quality' && (
                      <div className="absolute bottom-10 right-0 z-30 w-44 rounded-xl border border-[#1E2636] bg-[#0D111A] p-1">
                        {video.videoStreams.map((stream) => (
                          <button
                            key={stream.quality}
                            type="button"
                            onClick={() => {
                              const saved = currentTime;
                              setSelectedQuality(stream.quality);
                              setOpenMenu(null);
                              setTimeout(() => {
                                if (videoRef.current) videoRef.current.currentTime = saved;
                              }, 60);
                            }}
                            className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-xs cursor-pointer ${
                              selectedQuality === stream.quality ? 'bg-sky-500/20 text-sky-300' : 'text-slate-300 hover:bg-[#131926]'
                            }`}
                          >
                            <span>{stream.quality}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* Sleep Timer */}
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setOpenMenu(openMenu === 'sleep' ? null : 'sleep')}
                    aria-label="Sleep timer"
                    className={`hidden sm:inline-flex h-8 items-center gap-1 rounded-lg px-1.5 text-xs cursor-pointer ${
                      sleepOption !== null ? 'bg-violet-500/20 text-violet-300' : 'text-slate-200 hover:bg-white/10'
                    }`}
                  >
                    <Moon className="h-3.5 w-3.5" />
                    {sleepRemainingSec !== null && (
                      <span className="font-mono text-[10px]">{Math.ceil(sleepRemainingSec / 60)}m</span>
                    )}
                  </button>
                  {openMenu === 'sleep' && (
                    <div className="absolute bottom-10 right-0 z-30 w-36 rounded-xl border border-[#1E2636] bg-[#0D111A] p-1">
                      {SLEEP_OPTIONS.map((opt) => (
                        <button
                          key={opt.label}
                          type="button"
                          onClick={() => {
                            setSleepOption(opt.value);
                            setOpenMenu(null);
                          }}
                          className={`flex w-full items-center rounded-lg px-2.5 py-1.5 text-xs cursor-pointer ${
                            sleepOption === opt.value ? 'bg-violet-500/20 text-violet-300' : 'text-slate-300 hover:bg-[#131926]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Touch Lock */}
                <button
                  type="button"
                  onClick={() => setTouchLocked(true)}
                  aria-label="Lock touch controls"
                  title="Touch Lock"
                  className="hidden sm:flex h-8 w-8 items-center justify-center rounded-lg text-slate-300 hover:bg-white/10 cursor-pointer"
                >
                  <Lock className="h-3.5 w-3.5" />
                </button>

                {/* PiP */}
                {!audioOnly && (
                  <button
                    type="button"
                    onClick={() => void handlePiP()}
                    aria-label="Picture in Picture"
                    className="hidden sm:flex h-8 w-8 items-center justify-center rounded-lg text-slate-200 hover:bg-white/10 cursor-pointer"
                  >
                    <PictureInPicture2 className="h-4 w-4" />
                  </button>
                )}

                {/* Fullscreen */}
                <button
                  type="button"
                  onClick={() => void handleFullscreen()}
                  aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-200 hover:bg-white/10 cursor-pointer"
                >
                  {isFullscreen ? <Minimize className="h-4 w-4" /> : <Maximize className="h-4 w-4" />}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }
);
