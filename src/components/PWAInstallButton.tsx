import { useState } from 'react';
import { Download, Share, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  compact?: boolean;
}

export function PWAInstallButton({ compact = false }: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        aria-label="Install PipeStream AI app"
        className="inline-flex min-h-[40px] items-center justify-center gap-2 rounded-lg bg-sky-500 px-3.5 py-2 text-xs font-semibold text-[#07090E] hover:bg-sky-400 active:scale-[0.98] gpu-transition whitespace-nowrap shrink-0 cursor-pointer"
      >
        <Download className="h-4 w-4" aria-hidden="true" />
        {!compact && <span>Install App</span>}
      </button>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setShowGuide(true)}
        aria-label="Add to Home Screen guide"
        className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg border border-[#1E2636] bg-[#0D111A] px-3 py-2 text-xs font-medium text-slate-200 hover:bg-[#131926] active:scale-[0.98] gpu-transition whitespace-nowrap shrink-0 cursor-pointer"
      >
        <Download className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
        {!compact && <span>{isIOS ? 'iPad Install' : 'Install PWA'}</span>}
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pwa-guide-title"
        >
          <div className="w-full max-w-sm rounded-2xl border border-[#1E2636] bg-[#0D111A] p-6">
            <div className="flex items-start justify-between gap-4">
              <h2 id="pwa-guide-title" className="text-base font-semibold text-slate-100">
                Run Fullscreen on iPad / Mobile
              </h2>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="Close install guide"
                className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-[#131926] hover:text-slate-100 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <ol className="mt-4 space-y-3 text-sm leading-relaxed text-slate-300">
              <li className="flex items-start gap-2.5">
                <span className="font-mono text-xs font-semibold text-sky-400 mt-0.5">1.</span>
                <span>
                  In Safari on iPad or iPhone, tap the{' '}
                  <span className="inline-flex items-center gap-1 font-medium text-slate-100">
                    <Share className="inline h-3.5 w-3.5" aria-hidden="true" /> Share
                  </span>{' '}
                  button in the toolbar.
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <span className="font-mono text-xs font-semibold text-sky-400 mt-0.5">2.</span>
                <span>
                  Scroll down and tap <strong className="text-slate-100">Add to Home Screen</strong>.
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <span className="font-mono text-xs font-semibold text-sky-400 mt-0.5">3.</span>
                <span>Launch PipeStream from your Home Screen for distraction-free OLED fullscreen playback.</span>
              </li>
            </ol>
            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="mt-5 w-full min-h-[44px] rounded-xl bg-sky-500 text-sm font-semibold text-[#07090E] hover:bg-sky-400 gpu-transition cursor-pointer"
            >
              Got it
            </button>
          </div>
        </div>
      )}
    </>
  );
}
