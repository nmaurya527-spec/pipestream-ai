import { useRef, useState } from 'react';
import { Maximize2, Pause, Play, X } from 'lucide-react';
import type { VideoSummary } from '../types/pipestream';
import { ChannelAvatar } from './ChannelAvatar';

interface MiniPlayerProps {
  video: VideoSummary;
  playing: boolean;
  onTogglePlay: () => void;
  onExpand: () => void;
  onClose: () => void;
}

export function MiniPlayer({
  video,
  playing,
  onTogglePlay,
  onExpand,
  onClose,
}: MiniPlayerProps) {
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);

  return (
    <div
      role="region"
      aria-label="Floating mini player"
      data-testid="mini-player"
      style={{ transform: `translate3d(${offset.x}px, ${offset.y}px, 0)` }}
      onPointerDown={(e) => {
        if ((e.target as HTMLElement).closest('button')) return;
        dragRef.current = {
          startX: e.clientX,
          startY: e.clientY,
          origX: offset.x,
          origY: offset.y,
        };
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (!dragRef.current) return;
        const dx = e.clientX - dragRef.current.startX;
        const dy = e.clientY - dragRef.current.startY;
        setOffset({
          x: Math.max(-280, Math.min(20, dragRef.current.origX + dx)),
          y: Math.max(-420, Math.min(10, dragRef.current.origY + dy)),
        });
      }}
      onPointerUp={() => {
        dragRef.current = null;
      }}
      className="fixed bottom-20 right-3 md:bottom-6 md:right-6 z-40 w-[300px] sm:w-[340px] rounded-2xl border border-[#1E2636] bg-[#0D111A]/95 shadow-2xl overflow-hidden cursor-grab active:cursor-grabbing touch-none"
    >
      <div className="flex items-center gap-3 p-2.5">
        <button
          type="button"
          onClick={onExpand}
          className="relative h-14 w-24 shrink-0 overflow-hidden rounded-lg bg-black cursor-pointer"
          aria-label="Restore full player"
        >
          {video.thumbnail && (
            <img
              src={video.thumbnail}
              alt={video.title}
              referrerPolicy="no-referrer"
              className="h-full w-full object-cover"
            />
          )}
        </button>

        <button
          type="button"
          onClick={onExpand}
          className="min-w-0 flex-1 text-left cursor-pointer"
        >
          <p className="truncate text-xs font-semibold text-slate-100">
            {video.cleanTitle || video.title}
          </p>
          <div className="mt-1 flex items-center gap-1.5 min-w-0">
            <ChannelAvatar src={video.channelAvatar} name={video.channelName} size="xs" />
            <span className="truncate text-[11px] text-slate-400">{video.channelName}</span>
          </div>
        </button>

        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={onTogglePlay}
            aria-label={playing ? 'Pause mini player' : 'Play mini player'}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-100 hover:bg-[#131926] cursor-pointer"
          >
            {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
          </button>
          <button
            type="button"
            onClick={onExpand}
            aria-label="Expand player"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-300 hover:bg-[#131926] hover:text-white cursor-pointer"
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close mini player"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-[#131926] hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
