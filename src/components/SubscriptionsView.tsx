import { useCallback, useEffect, useMemo, useState } from 'react';
import { Bell, FolderPlus, Play, RefreshCw, Trash2 } from 'lucide-react';
import type { SubscribedChannel, VideoSummary } from '../types/pipestream';
import { fetchChannelUploads } from '../services/pipedApi';
import { ChannelAvatar } from './ChannelAvatar';
import { VideoCard } from './VideoCard';

interface SubscriptionsViewProps {
  subscriptions: SubscribedChannel[];
  groups: string[];
  deArrowEnabled: boolean;
  returnDislikesEnabled: boolean;
  watchLaterIds: Set<string>;
  progressById: Map<string, number>;
  onSelectVideo: (video: VideoSummary, queue?: VideoSummary[]) => void;
  onToggleWatchLater: (video: VideoSummary) => void;
  onUnsubscribe: (channelId: string) => void;
  onAssignGroup: (channelId: string, group: string) => void;
  onAddGroup: (name: string) => void;
}

export function SubscriptionsView({
  subscriptions,
  groups,
  deArrowEnabled,
  returnDislikesEnabled,
  watchLaterIds,
  progressById,
  onSelectVideo,
  onToggleWatchLater,
  onUnsubscribe,
  onAssignGroup,
  onAddGroup,
}: SubscriptionsViewProps) {
  const [selectedChannelId, setSelectedChannelId] = useState<string>('all');
  const [selectedGroup, setSelectedGroup] = useState<string>('All');
  const [newGroupName, setNewGroupName] = useState('');
  const [addingGroup, setAddingGroup] = useState(false);

  const [channelVideos, setChannelVideos] = useState<Record<string, VideoSummary[]>>({});
  const [loading, setLoading] = useState(false);

  const loadAllSubscribed = useCallback(async () => {
    if (subscriptions.length === 0) {
      setChannelVideos({});
      return;
    }
    setLoading(true);
    const entries = await Promise.all(
      subscriptions.map(async (sub) => {
        const res = await fetchChannelUploads(sub.channelId);
        // Strictly tag videos with subscribed channel metadata & avatar
        const enriched = res.videos.map((v) => ({
          ...v,
          channelId: sub.channelId,
          channelName: v.channelName || sub.channelName,
          channelAvatar: v.channelAvatar || res.channelAvatar || sub.avatar,
        }));
        return [sub.channelId, enriched] as const;
      })
    );
    const map: Record<string, VideoSummary[]> = {};
    for (const [id, vids] of entries) {
      map[id] = vids;
    }
    setChannelVideos(map);
    setLoading(false);
  }, [subscriptions]);

  useEffect(() => {
    void loadAllSubscribed();
  }, [loadAllSubscribed]);

  const filteredChannels = useMemo(() => {
    if (selectedGroup === 'All') return subscriptions;
    return subscriptions.filter((s) => (s.group || '') === selectedGroup);
  }, [subscriptions, selectedGroup]);

  // STRICTLY AND ONLY videos belonging to subscribed channels!
  const feedVideos = useMemo(() => {
    const allowedIds = new Set(
      selectedChannelId === 'all'
        ? filteredChannels.map((s) => s.channelId)
        : [selectedChannelId]
    );

    const out: VideoSummary[] = [];
    for (const subId of allowedIds) {
      const vids = channelVideos[subId] || [];
      for (const v of vids) {
        out.push(v);
      }
    }
    // Round-robin chronological blend by index/uploaded date so one channel doesn't bury others
    return out.sort((a, b) => (b.uploaded || 0) - (a.uploaded || 0));
  }, [channelVideos, filteredChannels, selectedChannelId]);

  const handlePlayAll = () => {
    if (feedVideos.length > 0) {
      onSelectVideo(feedVideos[0], feedVideos);
    }
  };

  if (subscriptions.length === 0) {
    return (
      <section className="rounded-2xl border border-dashed border-[#1E2636] bg-[#0D111A]/60 px-6 py-16 text-center space-y-3">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#131926] text-sky-400">
          <Bell className="h-6 w-6" aria-hidden="true" />
        </div>
        <h2 className="text-lg font-bold text-slate-100">Your Private Subscriptions Hub is empty</h2>
        <p className="mx-auto max-w-md text-sm text-slate-400">
          Tap <span className="text-sky-400 font-medium">Subscribe</span> on any video or creator card. Your subscriptions stay 100% local inside IndexedDB—zero outside recommendations will ever appear here.
        </p>
      </section>
    );
  }

  return (
    <section className="space-y-5" data-testid="subscriptions-view">
      {/* Header & Play All */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-100 flex items-center gap-2">
            <Bell className="h-5 w-5 text-sky-400" aria-hidden="true" />
            <span>Subscriptions</span>
          </h1>
          <p className="text-xs text-slate-400 mt-0.5">
            100% pure local feed · {subscriptions.length} subscribed {subscriptions.length === 1 ? 'channel' : 'channels'} · Zero outside videos
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={feedVideos.length === 0}
            onClick={handlePlayAll}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-sky-500 px-3.5 text-xs font-semibold text-[#07090E] hover:bg-sky-400 disabled:opacity-40 cursor-pointer whitespace-nowrap"
          >
            <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
            <span>Play All Subscribed Latest</span>
          </button>
          <button
            type="button"
            onClick={() => void loadAllSubscribed()}
            disabled={loading}
            aria-label="Refresh subscriptions feed"
            className="inline-flex h-[38px] w-[38px] items-center justify-center rounded-xl border border-[#1E2636] bg-[#0D111A] text-slate-300 hover:text-white cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Custom Subscription Groups */}
      <div className="flex flex-wrap items-center gap-2">
        {['All', ...groups].map((g) => (
          <button
            key={g}
            type="button"
            onClick={() => {
              setSelectedGroup(g);
              setSelectedChannelId('all');
            }}
            className={`min-h-[34px] rounded-lg px-3 text-xs font-medium cursor-pointer whitespace-nowrap ${
              selectedGroup === g
                ? 'bg-violet-500/20 border border-violet-500/40 text-violet-200'
                : 'border border-[#1E2636] bg-[#0D111A] text-slate-300 hover:bg-[#131926]'
            }`}
          >
            {g}
          </button>
        ))}
        {addingGroup ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const clean = newGroupName.trim();
              if (clean) {
                onAddGroup(clean);
                setNewGroupName('');
                setAddingGroup(false);
              }
            }}
            className="flex items-center gap-1.5"
          >
            <input
              type="text"
              value={newGroupName}
              onChange={(e) => setNewGroupName(e.target.value)}
              placeholder="Group name…"
              className="h-[34px] w-32 rounded-lg border border-[#1E2636] bg-[#07090E] px-2.5 text-xs text-slate-100 focus:border-sky-400 focus:outline-none"
            />
            <button
              type="submit"
              className="h-[34px] rounded-lg bg-sky-500 px-2.5 text-xs font-semibold text-[#07090E] cursor-pointer"
            >
              Add
            </button>
          </form>
        ) : (
          <button
            type="button"
            onClick={() => setAddingGroup(true)}
            className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-dashed border-[#1E2636] px-2.5 text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
          >
            <FolderPlus className="h-3.5 w-3.5" />
            <span>New Group</span>
          </button>
        )}
      </div>

      {/* Horizontal real-logo channel avatar chips */}
      <div className="flex items-center gap-3 overflow-x-auto no-scrollbar pb-1">
        <button
          type="button"
          onClick={() => setSelectedChannelId('all')}
          className={`flex shrink-0 flex-col items-center gap-1.5 rounded-2xl border px-3.5 py-2.5 cursor-pointer ${
            selectedChannelId === 'all'
              ? 'border-sky-500/60 bg-sky-500/10 text-sky-300'
              : 'border-[#1E2636] bg-[#0D111A] text-slate-300 hover:bg-[#131926]'
          }`}
        >
          <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#131926] border border-[#1E2636] text-xs font-bold">
            ALL
          </div>
          <span className="max-w-[76px] truncate text-[11px] font-medium">All ({filteredChannels.length})</span>
        </button>

        {filteredChannels.map((sub) => (
          <div
            key={sub.channelId}
            className={`group flex shrink-0 flex-col items-center gap-1.5 rounded-2xl border px-3 py-2.5 ${
              selectedChannelId === sub.channelId
                ? 'border-sky-500/60 bg-sky-500/10'
                : 'border-[#1E2636] bg-[#0D111A]'
            }`}
          >
            <button
              type="button"
              onClick={() => setSelectedChannelId(sub.channelId)}
              className="flex flex-col items-center gap-1.5 cursor-pointer"
            >
              <ChannelAvatar src={sub.avatar} name={sub.channelName} size="md" />
              <span className="max-w-[84px] truncate text-[11px] font-medium text-slate-200">
                {sub.channelName}
              </span>
            </button>
            <div className="flex items-center gap-1">
              <select
                aria-label={`Group for ${sub.channelName}`}
                value={sub.group || ''}
                onChange={(e) => onAssignGroup(sub.channelId, e.target.value)}
                className="rounded border border-[#1E2636] bg-[#07090E] px-1 py-0.5 text-[10px] text-slate-400 focus:outline-none"
              >
                <option value="">No group</option>
                {groups.map((g) => (
                  <option key={g} value={g}>{g}</option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => onUnsubscribe(sub.channelId)}
                aria-label={`Unsubscribe from ${sub.channelName}`}
                className="text-slate-500 hover:text-red-400 cursor-pointer"
              >
                <Trash2 className="h-3 w-3" />
              </button>
            </div>
          </div>
        ))}
      </div>

      {/* Pure subscribed-only video grid */}
      {loading && feedVideos.length === 0 ? (
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="space-y-3">
              <div className="aspect-video w-full rounded-xl bg-[#0D111A] border border-[#1E2636]/60" />
              <div className="h-4 w-4/5 rounded bg-[#0D111A]" />
            </div>
          ))}
        </div>
      ) : feedVideos.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[#1E2636] bg-[#0D111A]/40 px-6 py-12 text-center text-sm text-slate-400">
          No uploads loaded for this selection yet. Try refreshing or picking another group.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-x-5 gap-y-7 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {feedVideos.map((v) => (
            <VideoCard
              key={`${v.channelId}-${v.id}`}
              video={v}
              deArrowEnabled={deArrowEnabled}
              returnDislikesEnabled={returnDislikesEnabled}
              progressSeconds={progressById.get(v.id) || 0}
              isInWatchLater={watchLaterIds.has(v.id)}
              onSelect={(video) => onSelectVideo(video, feedVideos)}
              onToggleWatchLater={onToggleWatchLater}
            />
          ))}
        </div>
      )}
    </section>
  );
}
