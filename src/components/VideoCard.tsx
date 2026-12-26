import { useEffect, useState } from 'react';
import { Clock, Play, Check, EyeOff } from 'lucide-react';
import type { VideoSummary } from '../types/pipestream';
import { formatCompactCount, formatTimestamp } from '../utils/sponsorBlock';
import { cleanClickbaitTitle } from '../utils/dearrow';
import { ChannelAvatar } from './ChannelAvatar';

const prefetchedIds = new Set<string>();

interface VideoCardProps {
  video: VideoSummary;
  deArrowEnabled: boolean;
  returnDislikesEnabled: boolean;
  progressSeconds?: number;
  isInWatchLater: boolean;
  onSelect: (video: VideoSummary) => void;
  onToggleWatchLater: (video: VideoSummary) => void;
  onNotInterested?: (video: VideoSummary) => void;
  compact?: boolean;
}

export function VideoCard({
  video,
  deArrowEnabled,
  returnDislikesEnabled,
  progressSeconds = 0,
  isInWatchLater,
  onSelect,
  onToggleWatchLater,
  onNotInterested,
  compact = false,
}: VideoCardProps) {
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    if (!video.id || prefetchedIds.has(video.id)) return;
    prefetchedIds.add(video.id);
    void fetch(`/api/prefetch/${encodeURIComponent(video.id)}`).catch(() => {});
  }, [video.id]);

  const displayTitle = deArrowEnabled
    ? cleanClickbaitTitle(video.title, video.cleanTitle)
    : video.title;

  const progressPct =
    video.duration > 0 && progressSeconds > 0
      ? Math.min(100, Math.round((progressSeconds / video.duration) * 100))
      : 0;

  const likeRatio =
    returnDislikesEnabled &&
    typeof video.likes === 'number' &&
    typeof video.dislikes === 'number' &&
    video.likes + video.dislikes > 0
      ? Math.round((video.likes / (video.likes + video.dislikes)) * 100)
      : null;

  return (
    <article className="group flex flex-col">
      <div className="relative aspect-video w-full overflow-hidden rounded-xl bg-[#0D111A] border border-[#1E2636]/70">
        <button
          type="button"
          onClick={() => {
            if (video.id && !prefetchedIds.has(video.id)) {
              prefetchedIds.add(video.id);
              void fetch(`/api/prefetch/${encodeURIComponent(video.id)}`).catch(() => {});
            }
            onSelect(video);
          }}
          aria-label={`Play ${displayTitle}`}
          className="block h-full w-full text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 cursor-pointer"
        >
          {video.thumbnail && !imgError ? (
            <img
              src={video.thumbnail}
              alt={displayTitle}
              referrerPolicy="no-referrer"
              loading="lazy"
              onError={() => setImgError(true)}
              className="h-full w-full object-cover group-hover:scale-[1.02] gpu-transition"
            />
          ) : (
            <div className="flex h-full w-full flex-col items-center justify-center bg-[#0D111A] p-4 text-center">
              <Play className="h-7 w-7 text-slate-600 mb-2" aria-hidden="true" />
              <span className="text-xs text-slate-500 line-clamp-2">{video.channelName}</span>
            </div>
          )}

          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-black/80 via-black/30 to-transparent" />

          {video.duration > 0 && (
            <span className="absolute bottom-2 right-2 rounded-md bg-black/85 px-1.5 py-0.5 font-mono text-[11px] font-medium tabular-nums text-slate-100">
              {formatTimestamp(video.duration)}
            </span>
          )}

          {progressPct > 2 && (
            <div className="absolute inset-x-0 bottom-0 h-1 bg-slate-800/80">
              <div
                className="h-full bg-sky-400"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          )}
        </button>

        {/* Watch Later & Not Interested quick controls */}
        <div className="absolute right-2 top-2 flex items-center gap-1">
          {onNotInterested && !compact && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onNotInterested(video);
              }}
              aria-label={`Not interested in ${video.channelName}`}
              title="Not Interested (suppresses channel locally)"
              className="flex h-8 w-8 items-center justify-center rounded-lg bg-black/75 text-slate-200 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover:bg-black hover:text-amber-300 gpu-transition cursor-pointer"
            >
              <EyeOff className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleWatchLater(video);
            }}
            aria-label={isInWatchLater ? `Remove ${displayTitle} from Watch Later` : `Save ${displayTitle} to Watch Later`}
            title={isInWatchLater ? 'Saved in Watch Later' : 'Save to Watch Later'}
            className="flex h-8 w-8 items-center justify-center rounded-lg bg-black/75 text-slate-100 opacity-90 hover:bg-black hover:text-sky-400 focus-visible:opacity-100 md:opacity-0 md:group-hover:opacity-100 gpu-transition cursor-pointer"
          >
            {isInWatchLater ? <Check className="h-3.5 w-3.5 text-sky-400" /> : <Clock className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>

      {/* Real channel logo + title + inline metadata */}
      <div className={`flex items-start gap-2.5 ${compact ? 'mt-2' : 'mt-3'}`}>
        {!compact && (
          <button
            type="button"
            onClick={() => {
            if (video.id && !prefetchedIds.has(video.id)) {
              prefetchedIds.add(video.id);
              void fetch(`/api/prefetch/${encodeURIComponent(video.id)}`).catch(() => {});
            }
            onSelect(video);
          }}
            aria-label={video.channelName}
            className="mt-0.5 shrink-0 cursor-pointer"
          >
            <ChannelAvatar src={video.channelAvatar} name={video.channelName} size="sm" />
          </button>
        )}
        <div className="min-w-0 flex-1">
          <button
            type="button"
            onClick={() => {
            if (video.id && !prefetchedIds.has(video.id)) {
              prefetchedIds.add(video.id);
              void fetch(`/api/prefetch/${encodeURIComponent(video.id)}`).catch(() => {});
            }
            onSelect(video);
          }}
            className="block w-full text-left focus-visible:outline-none focus-visible:text-sky-300 cursor-pointer"
          >
            <h3
              className={`font-medium leading-snug text-slate-100 group-hover:text-sky-300 gpu-transition line-clamp-2 ${
                compact ? 'text-[13px]' : 'text-[14.5px]'
              }`}
            >
              {displayTitle}
            </h3>
          </button>

          <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-slate-400 tabular-nums">
            <span className="truncate max-w-[155px] text-slate-300">{video.channelName}</span>
            {video.isShort && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-sky-400">Short</span>
              </>
            )}
            {video.publishedText && (
              <>
                <span aria-hidden="true">·</span>
                <span>{video.publishedText}</span>
              </>
            )}
            {likeRatio !== null && (
              <>
                <span aria-hidden="true">·</span>
                <span>{likeRatio}% liked</span>
              </>
            )}
            {!returnDislikesEnabled && typeof video.views === 'number' && (
              <>
                <span aria-hidden="true">·</span>
                <span>{formatCompactCount(video.views)} views</span>
              </>
            )}
          </div>
        </div>
      </div>
    </article>
  );
}
