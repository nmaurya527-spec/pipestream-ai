import type { ReactNode } from 'react';

interface RichDescriptionProps {
  text: string;
  onSeek: (seconds: number) => void;
}

function parseTimestampToSeconds(ts: string): number {
  const parts = ts.split(':').map((p) => Number(p));
  if (parts.some((n) => !Number.isFinite(n))) return 0;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return 0;
}

/**
 * Safely renders the complete, untruncated video description with clickable
 * timestamps and external https:// links (zero dangerouslySetInnerHTML).
 */
export function RichDescription({ text, onSeek }: RichDescriptionProps) {
  const lines = (text || '').split(/\r?\n/);
  const tokenRegex = /(https?:\/\/[^\s<>()]+)|(?<!\d)(\d{1,2}:\d{2}(?::\d{2})?)(?!\d)/g;

  return (
    <div className="space-y-1 text-sm leading-relaxed text-slate-300 break-words">
      {lines.map((line, lineIdx) => {
        if (!line.trim()) {
          return <div key={lineIdx} className="h-2" aria-hidden="true" />;
        }

        const nodes: ReactNode[] = [];
        let lastIndex = 0;
        let match: RegExpExecArray | null;
        tokenRegex.lastIndex = 0;

        while ((match = tokenRegex.exec(line)) !== null) {
          if (match.index > lastIndex) {
            nodes.push(line.slice(lastIndex, match.index));
          }
          const url = match[1];
          const ts = match[2];
          if (url) {
            nodes.push(
              <a
                key={`${lineIdx}-${match.index}`}
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                className="text-sky-400 hover:text-sky-300 underline decoration-sky-400/40 break-all"
              >
                {url}
              </a>
            );
          } else if (ts) {
            const secs = parseTimestampToSeconds(ts);
            nodes.push(
              <button
                key={`${lineIdx}-${match.index}`}
                type="button"
                onClick={() => onSeek(secs)}
                className="font-mono text-xs text-sky-400 hover:text-sky-300 underline decoration-sky-400/40 cursor-pointer"
              >
                {ts}
              </button>
            );
          }
          lastIndex = match.index + match[0].length;
        }

        if (lastIndex < line.length) {
          nodes.push(line.slice(lastIndex));
        }

        return <p key={lineIdx}>{nodes}</p>;
      })}
    </div>
  );
}
