import type { SponsorCategory, SponsorSegment } from '../types/pipestream';

export const CATEGORY_META: Record<
  SponsorCategory,
  { label: string; shortLabel: string; color: string; bgClass: string }
> = {
  sponsor: {
    label: 'Paid Sponsor',
    shortLabel: 'Sponsor',
    color: '#F59E0B',
    bgClass: 'bg-amber-500',
  },
  selfpromo: {
    label: 'Self-Promotion / Merch',
    shortLabel: 'Self-Promo',
    color: '#EAB308',
    bgClass: 'bg-yellow-500',
  },
  interaction: {
    label: 'Subscribe / Like Reminder',
    shortLabel: 'Reminder',
    color: '#EC4899',
    bgClass: 'bg-pink-500',
  },
  intro: {
    label: 'Intermission / Intro Animation',
    shortLabel: 'Intro',
    color: '#34D399',
    bgClass: 'bg-emerald-400',
  },
  outro: {
    label: 'Endcards / Credits',
    shortLabel: 'Outro',
    color: '#38BDF8',
    bgClass: 'bg-sky-400',
  },
  preview: {
    label: 'Preview / Recap',
    shortLabel: 'Preview',
    color: '#60A5FA',
    bgClass: 'bg-blue-400',
  },
  music_offtopic: {
    label: 'Non-Music Section',
    shortLabel: 'Off-Topic',
    color: '#A78BFA',
    bgClass: 'bg-violet-400',
  },
};

export function createDefaultSponsorCategories(): Record<SponsorCategory, boolean> {
  return {
    sponsor: true,
    selfpromo: true,
    interaction: true,
    intro: true,
    outro: true,
    preview: true,
    music_offtopic: true,
  };
}

export function findActiveSkipSegment(
  currentTime: number,
  segments: SponsorSegment[],
  enabledCategories: Record<SponsorCategory, boolean>,
  skippedIds: Set<string>,
  undoneIds?: Set<string>
): SponsorSegment | null {
  for (const seg of segments) {
    if (!enabledCategories[seg.category]) continue;
    if (skippedIds.has(seg.uuid)) continue;
    if (undoneIds?.has(seg.uuid)) continue;

    const [start, end] = seg.segment;
    if (end - start < 0.75) continue;
    // Trigger slightly inside the start boundary to avoid skipping on seek-back to exact 0
    if (currentTime >= start && currentTime < end - 0.35) {
      return seg;
    }
  }
  return null;
}

export function formatTimestamp(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const sStr = s.toString().padStart(2, '0');
  if (h > 0) {
    return `${h}:${m.toString().padStart(2, '0')}:${sStr}`;
  }
  return `${m}:${sStr}`;
}

export function parseTimestampToSeconds(raw: string): number | null {
  const cleaned = raw.trim().replace(/^\[|\]$/g, '');
  const match = cleaned.match(/^(?:(\d{1,2}):)?(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  const hours = match[1] ? Number(match[1]) : 0;
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  if (minutes >= 60 || seconds >= 60) return null;
  return hours * 3600 + minutes * 60 + seconds;
}

export function formatCompactCount(count: number | undefined): string {
  if (typeof count !== 'number' || !Number.isFinite(count) || count < 0) return '—';
  if (count >= 1_000_000) {
    return `${(count / 1_000_000).toFixed(count >= 10_000_000 ? 0 : 1)}M`;
  }
  if (count >= 1_000) {
    return `${(count / 1_000).toFixed(count >= 10_000 ? 0 : 1)}K`;
  }
  return count.toLocaleString('en-US');
}
