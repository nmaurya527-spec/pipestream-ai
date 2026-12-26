import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Mic, MicOff, Send, Sparkles, X, Loader2, CheckCircle2 } from 'lucide-react';
import type { AiAppAction, AiCommandResponse } from '../types/pipestream';

interface SpeechRecognitionInstance {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
}

interface AiCommandOverlayProps {
  open: boolean;
  onClose: () => void;
  appState: {
    route: string;
    activeVideoTitle?: string;
    playing?: boolean;
    currentTime?: number;
    duration?: number;
    audioOnly?: boolean;
    batterySaver?: boolean;
  };
  onExecuteActions: (actions: AiAppAction[], reply: string) => Promise<void>;
}

const SAMPLE_COMMANDS = [
  'Techno Gamerz ka latest GTA video chalao',
  '2x speed kar do',
  'Audio-only mode on karo',
  'Battery saver on karo',
  'Is video ka Hinglish summary batao',
  '10 minute aage badhao',
];

export function AiCommandOverlay({
  open,
  onClose,
  appState,
  onExecuteActions,
}: AiCommandOverlayProps) {
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [listening, setListening] = useState(false);
  const [voiceNote, setVoiceNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<
    Array<{ id: string; command: string; reply: string; actions: AiAppAction[] }>
  >([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const recRef = useRef<SpeechRecognitionInstance | null>(null);

  useEffect(() => {
    if (open) {
      setTimeout(() => inputRef.current?.focus(), 60);
    } else if (recRef.current) {
      recRef.current.stop();
      setListening(false);
    }
  }, [open]);

  if (!open) return null;

  const runCommand = async (rawCmd: string) => {
    const cmd = rawCmd.trim();
    if (!cmd || loading) return;
    setLoading(true);
    setError(null);
    setVoiceNote(null);

    try {
      const res = await fetch('/api/ai/command', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ command: cmd, state: appState }),
      });
      const data = (await res.json()) as AiCommandResponse & { error?: string };
      if (!res.ok || !Array.isArray(data.actions)) {
        throw new Error(data.error || `Command failed (${res.status})`);
      }

      setHistory((prev) => [
        {
          id: `${Date.now()}`,
          command: cmd,
          reply: data.reply || 'Done!',
          actions: data.actions,
        },
        ...prev.slice(0, 7),
      ]);
      setInput('');
      await onExecuteActions(data.actions, data.reply || 'Done!');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to execute AI command.');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void runCommand(input);
  };

  const handleToggleVoice = () => {
    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionInstance;
      webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
    };
    const Rec = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!Rec) {
      setVoiceNote('Voice input is not supported in this browser. Type your command below.');
      return;
    }

    if (listening && recRef.current) {
      recRef.current.stop();
      setListening(false);
      return;
    }

    try {
      const rec = new Rec();
      rec.lang = 'en-IN';
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      rec.onresult = (ev) => {
        const text = ev.results?.[0]?.[0]?.transcript || '';
        if (text) {
          setInput(text);
          void runCommand(text);
        }
      };
      rec.onerror = () => {
        setListening(false);
        setVoiceNote('Could not capture audio. Please check mic permissions.');
      };
      rec.onend = () => setListening(false);
      recRef.current = rec;
      setVoiceNote(null);
      setListening(true);
      rec.start();
    } catch {
      setListening(false);
      setVoiceNote('Voice recognition unavailable right now.');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/75 p-3 pt-16 sm:p-6 sm:pt-20"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ai-controller-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-xl overflow-hidden rounded-2xl border border-violet-500/40 bg-[#0D111A] shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-[#1E2636] px-4 py-3.5">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-violet-400" aria-hidden="true" />
            <h2 id="ai-controller-title" className="text-sm font-bold text-slate-100">
              PipeStream AI Controller
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close AI Controller"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-[#131926] hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Input Form */}
        <div className="p-4 space-y-3">
          <form onSubmit={handleSubmit} className="flex items-center gap-2">
            <label htmlFor="ai-controller-input" className="sr-only">
              Voice or text command for PipeStream AI
            </label>
            <input
              ref={inputRef}
              id="ai-controller-input"
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder='Try: "Techno Gamerz ka GTA video chalao"'
              disabled={loading}
              className="flex-1 min-h-[44px] rounded-xl border border-[#1E2636] bg-[#07090E] px-3.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-violet-400 focus:outline-none"
            />
            <button
              type="button"
              onClick={handleToggleVoice}
              aria-label={listening ? 'Stop voice listening' : 'Start voice command'}
              className={`flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-xl border cursor-pointer gpu-transition ${
                listening
                  ? 'border-red-500/60 bg-red-500/20 text-red-300'
                  : 'border-[#1E2636] bg-[#131926] text-slate-200 hover:border-violet-400/50'
              }`}
            >
              {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
            </button>
            <button
              type="submit"
              disabled={loading || !input.trim()}
              aria-label="Run AI command"
              className="flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-xl bg-violet-500 text-[#07090E] hover:bg-violet-400 disabled:opacity-40 cursor-pointer"
            >
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            </button>
          </form>

          {listening && (
            <p className="text-xs text-red-300">Listening… Speak in Hinglish or English.</p>
          )}
          {voiceNote && <p className="text-xs text-amber-300">{voiceNote}</p>}
          {error && (
            <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
              {error}
            </div>
          )}

          {/* Quick 1-tap commands */}
          <div className="flex flex-wrap gap-1.5">
            {SAMPLE_COMMANDS.map((cmd) => (
              <button
                key={cmd}
                type="button"
                disabled={loading}
                onClick={() => void runCommand(cmd)}
                className="rounded-lg border border-[#1E2636] bg-[#07090E] px-2.5 py-1.5 text-[11px] text-slate-300 hover:border-violet-400/50 hover:text-violet-200 disabled:opacity-50 cursor-pointer"
              >
                {cmd}
              </button>
            ))}
          </div>

          {/* Execution Log */}
          {history.length > 0 && (
            <div className="pt-2 border-t border-[#1E2636] space-y-2 max-h-56 overflow-y-auto">
              {history.map((item) => (
                <div
                  key={item.id}
                  className="rounded-xl border border-[#1E2636] bg-[#07090E] p-3 text-xs space-y-1.5"
                >
                  <p className="text-slate-400">“{item.command}”</p>
                  <div className="flex items-start gap-2 text-slate-100">
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 mt-0.5 shrink-0" />
                    <span>{item.reply}</span>
                  </div>
                  <p className="font-mono text-[10px] text-violet-300">
                    Actions: {item.actions.map((a) => a.type).join(' · ')}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
