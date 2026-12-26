import { useEffect, useState, type FormEvent } from 'react';
import {
  Ban,
  Clock,
  Download,
  Heart,
  History,
  ListVideo,
  Play,
  Plus,
  Trash2,
  Users,
} from 'lucide-react';
import type { OfflineMediaRecord, VideoSummary, WatchProfile } from '../types/pipestream';
import { idbDeleteOfflineMedia, idbListOfflineMedia } from '../services/indexedDb';
import { ChannelAvatar } from './ChannelAvatar';
import { VideoCard } from './VideoCard';
import { formatTimestamp } from '../utils/sponsorBlock';

interface LibraryViewProps {
  profile: WatchProfile;
  deArrowEnabled: boolean;
  returnDislikesEnabled: boolean;
  offlineRefreshToken?: number;
  onSelectVideo: (video: VideoSummary) => void;
  onToggleWatchLater: (video: VideoSummary) => void;
  onUnsubscribe: (channelId: string) => void;
  onCreatePlaylist: (name: string) => void;
  onDeletePlaylist: (playlistId: string) => void;
  onRemoveFromPlaylist: (playlistId: string, videoId: string) => void;
  onClearHistory: () => void;
  onUnblockChannel: (channelId: string) => void;
  onUnblockTopic: (topic: string) => void;
  onClearDislikes: () => void;
}

type LibraryTab = 'offline' | 'continue' | 'liked' | 'later' | 'playlists' | 'subs' | 'history' | 'blocked';

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 KB';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.round(bytes / 1024)} KB`;
}

export function LibraryView({
  profile,
  deArrowEnabled,
  returnDislikesEnabled,
  offlineRefreshToken = 0,
  onSelectVideo,
  onToggleWatchLater,
  onUnsubscribe,
  onCreatePlaylist,
  onDeletePlaylist,
  onRemoveFromPlaylist,
  onClearHistory,
  onUnblockChannel,
  onUnblockTopic,
  onClearDislikes,
}: LibraryViewProps) {
  const [tab, setTab] = useState<LibraryTab>('continue');
  const [newPlaylistName, setNewPlaylistName] = useState('');
  const [offlineItems, setOfflineItems] = useState<Array<Omit<OfflineMediaRecord, 'blob'>>>([]);

  useEffect(() => {
    void idbListOfflineMedia().then(setOfflineItems);
  }, [offlineRefreshToken]);

  const continueItems = profile.history.filter(
    (h) => !h.completed && h.progressSeconds > 5
  );
  const likedVideos = profile.likedVideos || [];
  const blockedChannelIds = profile.blockedChannelIds || [];
  const blockedTopics = profile.blockedTopics || [];
  const watchLaterIds = new Set(profile.watchLater.map((v) => v.id));

  const handleCreate = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = newPlaylistName.trim();
    if (!trimmed) return;
    onCreatePlaylist(trimmed);
    setNewPlaylistName('');
  };

  const handleDeleteOffline = async (id: string) => {
    try {
      await idbDeleteOfflineMedia(id);
      setOfflineItems((prev) => prev.filter((item) => item.id !== id));
    } catch {
      // ignore
    }
  };

  const tabs: Array<{ id: LibraryTab; label: string; count: number }> = [
    { id: 'continue', label: 'Continue Watching', count: continueItems.length },
    { id: 'offline', label: 'Saved Offline', count: offlineItems.length },
    { id: 'liked', label: 'Liked Videos', count: likedVideos.length },
    { id: 'later', label: 'Watch Later', count: profile.watchLater.length },
    { id: 'playlists', label: 'Playlists', count: profile.playlists.length },
    { id: 'subs', label: 'Subscriptions', count: profile.subscriptions.length },
    { id: 'history', label: 'History', count: profile.history.length },
    { id: 'blocked', label: 'Blocked / Disliked', count: blockedChannelIds.length + profile.dislikedVideoIds.length },
  ];

  return (
    <section className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-100">Local Library &amp; Vault</h1>
        <p className="mt-1 text-sm text-slate-400">
          Stored privately on this device (IndexedDB + LocalStorage). Zero cloud tracking.
        </p>
      </div>

      {/* Tabs */}
      <div
        className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1"
        role="tablist"
        aria-label="Library vault sections"
      >
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={`inline-flex min-h-[40px] items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-medium whitespace-nowrap shrink-0 gpu-transition cursor-pointer ${
              tab === t.id
                ? 'bg-sky-500 text-[#07090E] font-semibold'
                : 'border border-[#1E2636] bg-[#0D111A] text-slate-300 hover:bg-[#131926]'
            }`}
          >
            <span>{t.label}</span>
            <span
              className={`font-mono text-[11px] tabular-nums ${
                tab === t.id ? 'text-[#07090E]/75' : 'text-slate-500'
              }`}
            >
              {t.count}
            </span>
          </button>
        ))}
      </div>

      {tab === 'offline' && (
        offlineItems.length > 0 ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {offlineItems.map((item) => (
              <div
                key={item.id}
                className="flex flex-col rounded-2xl border border-[#1E2636] bg-[#0D111A] overflow-hidden"
              >
                <div className="relative aspect-video bg-black">
                  {item.thumbnail && (
                    <img
                      src={item.thumbnail}
                      alt={item.title}
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover"
                    />
                  )}
                  <span className="absolute left-2 top-2 rounded-md bg-emerald-500/90 px-2 py-0.5 text-[10px] font-semibold text-[#07090E]">
                    {item.mode === 'audio' ? 'Offline Audio' : `Offline ${item.quality}`}
                  </span>
                </div>
                <div className="p-3.5 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-slate-100">{item.title}</p>
                    <p className="mt-0.5 text-xs text-slate-400 tabular-nums">
                      {item.channelName} · {formatBytes(item.sizeBytes)}
                    </p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        onSelectVideo({
                          id: item.id,
                          title: item.title,
                          channelId: item.channelName,
                          channelName: item.channelName,
                          channelAvatar: item.channelAvatar,
                          thumbnail: item.thumbnail,
                          duration: item.duration,
                          publishedText: 'Saved offline',
                        })
                      }
                      aria-label={`Play offline ${item.title}`}
                      className="flex h-9 w-9 items-center justify-center rounded-lg bg-sky-500 text-[#07090E] cursor-pointer"
                    >
                      <Play className="h-4 w-4 fill-current" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteOffline(item.id)}
                      aria-label={`Delete offline ${item.title}`}
                      className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#1E2636] text-slate-400 hover:text-red-300 cursor-pointer"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <EmptyState
            icon={<Download className="h-7 w-7 text-slate-500" />}
            title="Offline Vault is empty"
            body="Tap Save Offline on any video page to store Audio (M4A) or Video (360p/720p) inside IndexedDB for offline playback."
          />
        )
      )}

      {tab === 'liked' && (
        likedVideos.length > 0 ? (
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {likedVideos.map((v) => (
              <VideoCard
                key={v.id}
                video={v}
                deArrowEnabled={deArrowEnabled}
                returnDislikesEnabled={returnDislikesEnabled}
                isInWatchLater={watchLaterIds.has(v.id)}
                onSelect={onSelectVideo}
                onToggleWatchLater={onToggleWatchLater}
              />
            ))}
          </div>
        ) : (
          <EmptyState
            icon={<Heart className="h-7 w-7 text-slate-500" />}
            title="No liked videos yet"
            body="Tap Like on any video to boost similar creators locally and collect favorites here—zero signal sent to YouTube."
          />
        )
      )}

      {tab === 'continue' && (
        continueItems.length > 0 ? (
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {continueItems.map((item) => (
              <VideoCard
                key={item.video.id}
                video={item.video}
                deArrowEnabled={deArrowEnabled}
                returnDislikesEnabled={returnDislikesEnabled}
                progressSeconds={item.progressSeconds}
                isInWatchLater={watchLaterIds.has(item.video.id)}
                onSelect={onSelectVideo}
                onToggleWatchLater={onToggleWatchLater}
              />
            ))}
          </div>
        ) : (
          <EmptyState
            icon={<Clock className="h-7 w-7 text-slate-500" />}
            title="Nothing in progress yet"
            body="Watch progress auto-saves every 3 seconds so reopening any video resumes at the exact second."
          />
        )
      )}

      {tab === 'later' && (
        profile.watchLater.length > 0 ? (
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {profile.watchLater.map((video) => (
              <VideoCard
                key={video.id}
                video={video}
                deArrowEnabled={deArrowEnabled}
                returnDislikesEnabled={returnDislikesEnabled}
                isInWatchLater
                onSelect={onSelectVideo}
                onToggleWatchLater={onToggleWatchLater}
              />
            ))}
          </div>
        ) : (
          <EmptyState
            icon={<Clock className="h-7 w-7 text-slate-500" />}
            title="Watch Later is empty"
            body="Tap the clock icon on any video card to queue it for later viewing or audio listening."
          />
        )
      )}

      {tab === 'playlists' && (
        <div className="space-y-6">
          <form onSubmit={handleCreate} className="flex flex-wrap items-center gap-2 max-w-md">
            <label htmlFor="new-playlist-name" className="sr-only">
              New playlist name
            </label>
            <input
              id="new-playlist-name"
              type="text"
              value={newPlaylistName}
              onChange={(e) => setNewPlaylistName(e.target.value)}
              placeholder="Create a playlist (e.g., Study Audio)…"
              className="flex-1 min-h-[42px] rounded-xl border border-[#1E2636] bg-[#0D111A] px-3.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
            />
            <button
              type="submit"
              disabled={!newPlaylistName.trim()}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-sky-500 px-4 text-xs font-semibold text-[#07090E] hover:bg-sky-400 disabled:opacity-40 cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              Create
            </button>
          </form>

          {profile.playlists.length === 0 ? (
            <EmptyState
              icon={<ListVideo className="h-7 w-7 text-slate-500" />}
              title="No custom playlists"
              body="Organize long-form lectures, documentaries, or audio-only sessions locally."
            />
          ) : (
            <div className="space-y-6">
              {profile.playlists.map((pl) => (
                <div key={pl.id} className="rounded-2xl border border-[#1E2636] bg-[#0D111A] p-4 sm:p-5">
                  <div className="flex items-center justify-between gap-4 pb-3 border-b border-[#1E2636]">
                    <div>
                      <h3 className="text-base font-semibold text-slate-100">{pl.name}</h3>
                      <p className="text-xs text-slate-400 tabular-nums">
                        {pl.videos.length} {pl.videos.length === 1 ? 'video' : 'videos'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onDeletePlaylist(pl.id)}
                      aria-label={`Delete playlist ${pl.name}`}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[#1E2636] px-3 text-xs text-slate-400 hover:border-red-500/40 hover:text-red-300 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Delete
                    </button>
                  </div>
                  {pl.videos.length === 0 ? (
                    <p className="mt-4 text-xs text-slate-500">
                      Open any video and click Playlist to add it here.
                    </p>
                  ) : (
                    <div className="mt-4 divide-y divide-[#1E2636]/70">
                      {pl.videos.map((v) => (
                        <div key={v.id} className="flex items-center justify-between gap-3 py-2.5">
                          <button
                            type="button"
                            onClick={() => onSelectVideo(v)}
                            className="flex flex-1 items-center gap-3 text-left min-w-0 cursor-pointer"
                          >
                            {v.thumbnail && (
                              <img
                                src={v.thumbnail}
                                alt={v.title}
                                referrerPolicy="no-referrer"
                                className="h-12 w-20 rounded-lg object-cover border border-[#1E2636] shrink-0"
                              />
                            )}
                            <div className="min-w-0">
                              <p className="truncate text-sm font-medium text-slate-100">{v.cleanTitle || v.title}</p>
                              <p className="text-xs text-slate-400 tabular-nums">
                                {v.channelName} · {formatTimestamp(v.duration)}
                              </p>
                            </div>
                          </button>
                          <button
                            type="button"
                            onClick={() => onRemoveFromPlaylist(pl.id, v.id)}
                            aria-label={`Remove ${v.title} from ${pl.name}`}
                            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-[#131926] hover:text-red-300 cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'subs' && (
        profile.subscriptions.length > 0 ? (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {profile.subscriptions.map((ch) => (
              <div
                key={ch.channelId}
                className="flex items-center justify-between gap-3 rounded-xl border border-[#1E2636] bg-[#0D111A] p-4"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <ChannelAvatar src={ch.avatar} name={ch.channelName} size="md" />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-slate-100">{ch.channelName}</p>
                    <p className="text-xs text-slate-400 tabular-nums">
                      {ch.group ? `${ch.group} · ` : ''}
                      {Math.round((profile.channels[ch.channelId]?.watchSeconds || 0) / 60)} min watched
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onUnsubscribe(ch.channelId)}
                  className="min-h-[36px] rounded-lg border border-[#1E2636] bg-[#131926] px-3 text-xs font-medium text-slate-300 hover:border-red-500/40 hover:text-red-300 cursor-pointer whitespace-nowrap"
                >
                  Unsubscribe
                </button>
              </div>
            ))}
          </div>
        ) : (
          <EmptyState
            icon={<Users className="h-7 w-7 text-slate-500" />}
            title="No local subscriptions"
            body="Subscribe to any channel while watching to build your private Subscriptions hub."
          />
        )
      )}

      {tab === 'history' && (
        <div className="space-y-4">
          {profile.history.length > 0 && (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={onClearHistory}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[#1E2636] bg-[#0D111A] px-3 text-xs text-slate-300 hover:border-red-500/40 hover:text-red-300 cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Clear History
              </button>
            </div>
          )}

          {profile.history.length > 0 ? (
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {profile.history.map((item) => (
                <VideoCard
                  key={item.video.id}
                  video={item.video}
                  deArrowEnabled={deArrowEnabled}
                  returnDislikesEnabled={returnDislikesEnabled}
                  progressSeconds={item.progressSeconds}
                  isInWatchLater={watchLaterIds.has(item.video.id)}
                  onSelect={onSelectVideo}
                  onToggleWatchLater={onToggleWatchLater}
                />
              ))}
            </div>
          ) : (
            <EmptyState
              icon={<History className="h-7 w-7 text-slate-500" />}
              title="Watch history is empty"
              body="Your local history powers recommendations and Top 5 Channel chips without leaving your device."
            />
          )}
        </div>
      )}

      {tab === 'blocked' && (
        <div className="space-y-6">
          <div className="rounded-2xl border border-[#1E2636] bg-[#0D111A] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-100">
                Suppressed / Blocked Channels ({blockedChannelIds.length})
              </h3>
              {profile.dislikedVideoIds.length > 0 && (
                <button
                  type="button"
                  onClick={onClearDislikes}
                  className="text-xs text-sky-400 hover:text-sky-300 cursor-pointer"
                >
                  Clear {profile.dislikedVideoIds.length} Dislikes
                </button>
              )}
            </div>
            {blockedChannelIds.length === 0 ? (
              <p className="text-xs text-slate-400">
                No channels blocked. Tap Not Interested or Dislike to suppress unwanted channels locally from Home and Up Next.
              </p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {blockedChannelIds.map((chId) => {
                  const name = profile.channels[chId]?.channelName || chId;
                  return (
                    <div
                      key={chId}
                      className="inline-flex items-center gap-2 rounded-xl border border-[#1E2636] bg-[#07090E] px-3 py-1.5 text-xs text-slate-200"
                    >
                      <Ban className="h-3.5 w-3.5 text-amber-400" />
                      <span>{name}</span>
                      <button
                        type="button"
                        onClick={() => onUnblockChannel(chId)}
                        className="text-sky-400 hover:text-sky-300 font-medium cursor-pointer"
                      >
                        Unblock
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {blockedTopics.length > 0 && (
            <div className="rounded-2xl border border-[#1E2636] bg-[#0D111A] p-4 space-y-3">
              <h3 className="text-sm font-semibold text-slate-100">Suppressed Topics ({blockedTopics.length})</h3>
              <div className="flex flex-wrap gap-2">
                {blockedTopics.map((topic) => (
                  <button
                    key={topic}
                    type="button"
                    onClick={() => onUnblockTopic(topic)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E2636] bg-[#07090E] px-2.5 py-1 text-xs text-slate-300 hover:text-white cursor-pointer"
                  >
                    <span>{topic}</span>
                    <span className="text-sky-400">×</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function EmptyState({
  icon,
  title,
  body,
}: {
  icon: React.ReactNode;
  title: string;
  body: string;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[#1E2636] bg-[#0D111A]/50 px-6 py-14 text-center">
      {icon}
      <h3 className="mt-3 text-base font-semibold text-slate-200">{title}</h3>
      <p className="mt-1 max-w-sm text-sm text-slate-400">{body}</p>
    </div>
  );
}
