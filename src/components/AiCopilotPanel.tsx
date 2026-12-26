import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Sparkles, Send, Target, Zap, Loader2, Trash2 } from 'lucide-react';
import type { AiMessage, VideoDetails } from '../types/pipestream';
import { parseTimestampToSeconds } from '../utils/sponsorBlock';

interface AiCopilotPanelProps {
  video: VideoDetails;
  language: 'english' | 'hinglish';
  onLanguageChange: (lang: 'english' | 'hinglish') => void;
  onSeek: (seconds: number) => void;
  messages: AiMessage[];
  onMessagesChange: (next: AiMessage[]) => void;
  autoTrigger?: { mode: 'summary' | 'timestamps'; token: number } | null;
}

function renderMessageWithTimestamps(text: string, onSeek: (seconds: number) => void): ReactNode {
  const regex = /(\[?(?:\d{1,2}:)?\d{1,2}:\d{2}\]?)/g;
  const parts = text.split(regex);
  return parts.map((part, idx) => {
    const secs = parseTimestampToSeconds(part);
    if (secs !== null && /^\[\d|^\d{1,2}:\d{2}/.test(part)) {
      return (
        <button
          key={idx}
          type="button"
          onClick={() => onSeek(secs)}
          className="mx-0.5 inline-flex items-center rounded bg-violet-500/15 px-1.5 py-0.5 font-mono text-[11px] font-medium tabular-nums text-violet-300 hover:bg-violet-500/25 hover:text-violet-200 cursor-pointer"
        >
          {part.replace(/^\[|\]$/g, '')}
        </button>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

export function AiCopilotPanel({
  video,
  language,
  onLanguageChange,
  onSeek,
  messages,
  onMessagesChange,
  autoTrigger,
}: AiCopilotPanelProps) {
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lastTriggerTokenRef = useRef<number>(0);

  useEffect(() => {
    if (autoTrigger && autoTrigger.token > lastTriggerTokenRef.current) {
      lastTriggerTokenRef.current = autoTrigger.token;
      void runCopilot(autoTrigger.mode);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoTrigger]);

  async function runCopilot(mode: 'summary' | 'timestamps' | 'chat', userText?: string) {
    if (loading) return;
    setError(null);
    setLoading(true);

    const displayPrompt =
      mode === 'summary'
        ? 'Quick Summary'
        : mode === 'timestamps'
          ? 'Key Timestamps'
          : (userText || '').trim();

    const userMsg: AiMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: displayPrompt,
      action: mode,
      createdAt: Date.now(),
    };
    const nextHistory = [...messages, userMsg];
    onMessagesChange(nextHistory);

    try {
      const res = await fetch('/api/ai/copilot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode,
          language,
          question: mode === 'chat' ? displayPrompt : undefined,
          history: messages.slice(-6).map((m) => ({ role: m.role, content: m.content })),
          video: {
            title: video.cleanTitle || video.title,
            channelName: video.channelName,
            duration: video.duration,
            description: video.description,
            chapters: video.chapters,
            transcript: video.transcript,
          },
        }),
      });

      const data = (await res.json()) as { reply?: string; error?: string };
      if (!res.ok || !data.reply) {
        throw new Error(data.error || `Request failed (${res.status})`);
      }

      const aiMsg: AiMessage = {
        id: `a-${Date.now()}`,
        role: 'assistant',
        content: data.reply,
        action: mode,
        createdAt: Date.now(),
      };
      onMessagesChange([...nextHistory, aiMsg]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach AI Copilot.');
    } finally {
      setLoading(false);
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmed = question.trim();
    if (!trimmed) return;
    setQuestion('');
    void runCopilot('chat', trimmed);
  }

  return (
    <div className="flex h-full flex-col">
      {/* Header controls */}
      <div className="flex items-center justify-between gap-2 pb-3 border-b border-[#1E2636]">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
          <Sparkles className="h-4 w-4 text-violet-400" aria-hidden="true" />
          <span>Video Copilot</span>
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-lg bg-[#07090E] p-0.5 border border-[#1E2636]" role="group" aria-label="AI language">
            <button
              type="button"
              onClick={() => onLanguageChange('hinglish')}
              className={`rounded-md px-2 py-1 text-[11px] font-medium gpu-transition cursor-pointer whitespace-nowrap ${
                language === 'hinglish'
                  ? 'bg-[#131926] text-violet-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Hinglish
            </button>
            <button
              type="button"
              onClick={() => onLanguageChange('english')}
              className={`rounded-md px-2 py-1 text-[11px] font-medium gpu-transition cursor-pointer whitespace-nowrap ${
                language === 'english'
                  ? 'bg-[#131926] text-violet-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              English
            </button>
          </div>
          {messages.length > 0 && (
            <button
              type="button"
              onClick={() => {
                onMessagesChange([]);
                setError(null);
              }}
              aria-label="Clear AI chat"
              title="Clear chat"
              className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-[#131926] hover:text-slate-200 cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* 1-tap AI action buttons */}
      <div className="mt-3 grid grid-cols-2 gap-2">
        <button
          type="button"
          disabled={loading}
          onClick={() => void runCopilot('summary')}
          className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-[#1E2636] bg-[#131926] px-3 py-2 text-xs font-medium text-slate-100 hover:border-violet-400/50 hover:text-violet-200 disabled:opacity-50 gpu-transition cursor-pointer whitespace-nowrap"
        >
          <Zap className="h-3.5 w-3.5 text-amber-400 shrink-0" aria-hidden="true" />
          <span>Quick Summary</span>
        </button>
        <button
          type="button"
          disabled={loading}
          onClick={() => void runCopilot('timestamps')}
          className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-[#1E2636] bg-[#131926] px-3 py-2 text-xs font-medium text-slate-100 hover:border-violet-400/50 hover:text-violet-200 disabled:opacity-50 gpu-transition cursor-pointer whitespace-nowrap"
        >
          <Target className="h-3.5 w-3.5 text-sky-400 shrink-0" aria-hidden="true" />
          <span>Key Timestamps</span>
        </button>
      </div>

      <p className="mt-2.5 text-[11px] text-slate-500">
        {video.transcript
          ? 'Context ready: title, description, chapters & transcript loaded.'
          : 'Context ready: title, description & chapters loaded.'}
      </p>

      {/* Messages area */}
      <div className="mt-3 flex-1 overflow-y-auto space-y-3 pr-1 min-h-[200px] max-h-[420px]">
        {messages.length === 0 && !error && (
          <div className="rounded-xl border border-dashed border-[#1E2636] p-4 text-xs leading-relaxed text-slate-400">
            Tap <strong className="text-slate-200">Quick Summary</strong> for a 30-second breakdown,{' '}
            <strong className="text-slate-200">Key Timestamps</strong> to skip filler, or ask any question below.
          </div>
        )}

        {messages.map((msg) => (
          <div
            key={msg.id}
            className={`rounded-xl px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-wrap ${
              msg.role === 'user'
                ? 'ml-6 bg-[#131926] text-slate-200 border border-[#1E2636]'
                : 'mr-2 bg-[#07090E] text-slate-200 border border-[#1E2636]'
            }`}
          >
            {msg.role === 'assistant'
              ? renderMessageWithTimestamps(msg.content, onSeek)
              : msg.content}
          </div>
        ))}

        {loading && (
          <div className="flex items-center gap-2 rounded-xl border border-[#1E2636] bg-[#07090E] px-3.5 py-3 text-xs text-violet-300">
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            <span>Analyzing video context…</span>
          </div>
        )}

        {error && (
          <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
            {error}
          </div>
        )}
      </div>

      {/* Chat input */}
      <form onSubmit={handleSubmit} className="mt-3 flex items-center gap-2 pt-3 border-t border-[#1E2636]">
        <label htmlFor="ai-copilot-input" className="sr-only">
          Ask about this video
        </label>
        <input
          id="ai-copilot-input"
          type="text"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Ask about this video…"
          disabled={loading}
          className="flex-1 min-h-[42px] rounded-xl border border-[#1E2636] bg-[#07090E] px-3 text-xs text-slate-100 placeholder:text-slate-500 focus:border-violet-400 focus:outline-none"
        />
        <button
          type="submit"
          disabled={loading || !question.trim()}
          aria-label="Send question to AI copilot"
          className="flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-xl bg-violet-500 text-[#07090E] hover:bg-violet-400 disabled:opacity-40 gpu-transition cursor-pointer"
        >
          <Send className="h-4 w-4" aria-hidden="true" />
        </button>
      </form>
    </div>
  );
}
