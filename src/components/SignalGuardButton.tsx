import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  CheckCircle2,
  FlaskConical,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  X,
} from 'lucide-react';
import {
  getPacketGuardSnapshot,
  runFirewallSelfTest,
  subscribePacketGuard,
  type PacketGuardSnapshot,
} from '../services/packetGuard';

function formatClock(ts: number): string {
  const d = new Date(ts);
  return d.toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function SignalGuardButton() {
  const [open, setOpen] = useState(false);
  const [snap, setSnap] = useState<PacketGuardSnapshot>(() => getPacketGuardSnapshot());
  const [testResult, setTestResult] = useState<{
    blocked: boolean;
    url: string;
    bytesSent: number;
    reason: string;
  } | null>(null);
  const [testing, setTesting] = useState(false);

  useEffect(() => {
    return subscribePacketGuard(setSnap);
  }, []);

  const handleTestFirewall = async () => {
    setTesting(true);
    const result = await runFirewallSelfTest();
    setTestResult(result);
    setTesting(false);
  };

  const isFlashing = snap.amberFlash;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={`YT Signal Guard active, ${snap.blockedCount} blocked leaks. Open Live Signal Radar`}
        data-testid="signal-guard-button"
        className={`inline-flex h-9 items-center gap-1.5 rounded-full border px-2.5 text-xs font-semibold whitespace-nowrap shrink-0 gpu-transition cursor-pointer ${
          isFlashing
            ? 'border-amber-400/70 bg-amber-500/20 text-amber-200 shadow-[0_0_16px_-4px_rgba(245,158,11,0.65)]'
            : 'border-emerald-500/45 bg-emerald-500/12 text-emerald-200 hover:bg-emerald-500/20 shadow-[0_0_14px_-5px_rgba(16,185,129,0.55)]'
        }`}
      >
        <span
          className={`h-2 w-2 rounded-full shrink-0 ${
            isFlashing ? 'bg-amber-400 animate-pulse' : 'bg-emerald-400 animate-pulse'
          }`}
          aria-hidden="true"
        />
        {isFlashing ? (
          <ShieldAlert className="h-3.5 w-3.5 text-amber-300 shrink-0" aria-hidden="true" />
        ) : (
          <ShieldCheck className="h-3.5 w-3.5 text-emerald-300 shrink-0" aria-hidden="true" />
        )}
        <span className="hidden xl:inline">
          {isFlashing ? 'Intercepted & Blocked!' : `Guard Active • ${snap.blockedCount} YT`}
        </span>
        <span className="xl:hidden font-mono tabular-nums">
          {snap.blockedCount} YT
        </span>
      </button>

      {open && typeof document !== 'undefined' && createPortal(
        <div
          className="fixed inset-0 z-50 flex justify-end bg-black/80"
          role="dialog"
          aria-modal="true"
          aria-label="Live Signal Radar Drawer"
          onClick={() => setOpen(false)}
        >
          <aside
            className="flex h-full w-full max-w-md flex-col border-l border-[#1E2636] bg-[#07090E] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-center justify-between border-b border-[#1E2636] px-5 py-4">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-emerald-500/40 bg-emerald-500/15 text-emerald-300 shrink-0">
                  <ShieldCheck className="h-5 w-5" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-sm font-semibold text-slate-100 truncate">
                    Live Signal Radar
                  </h2>
                  <p className="text-[11px] text-emerald-300/90">
                    Active Outgoing Firewall · 0-Leak Lock
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close Live Signal Radar"
                className="flex h-9 w-9 items-center justify-center rounded-xl border border-[#1E2636] bg-[#0D111A] text-slate-300 hover:bg-[#131926] cursor-pointer"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
              {/* Active Stream Route */}
              <div className="rounded-xl border border-[#1E2636] bg-[#0D111A] p-3.5">
                <p className="text-[11px] font-medium text-slate-400 uppercase tracking-wider">
                  Active Stream Route
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-1.5 font-mono text-xs">
                  <span className="rounded-md bg-[#131926] px-2 py-1 text-sky-300">App</span>
                  <span className="text-slate-500">→</span>
                  <span className="rounded-md bg-[#131926] px-2 py-1 text-emerald-300">Safe Proxy Pipe</span>
                  <span className="text-slate-500">→</span>
                  <span className="rounded-md bg-[#131926] px-2 py-1 text-slate-100">HTML5 Video</span>
                </div>
                <p className="mt-2.5 text-xs font-semibold text-emerald-300">
                  YouTube Reached: NO (0 direct connections)
                </p>
              </div>

              {/* Zero-Leak Counters */}
              <div className="grid grid-cols-3 gap-2.5">
                <div className="rounded-xl border border-[#1E2636] bg-[#0D111A] p-3">
                  <p className="text-[10px] text-slate-400">Blocked Leaks</p>
                  <p
                    className={`mt-1 font-mono text-xl font-bold tabular-nums ${
                      snap.blockedCount > 0 ? 'text-amber-300' : 'text-emerald-300'
                    }`}
                    data-testid="guard-blocked-count"
                  >
                    {snap.blockedCount}
                  </p>
                </div>
                <div className="rounded-xl border border-[#1E2636] bg-[#0D111A] p-3">
                  <p className="text-[10px] text-slate-400">View Signals</p>
                  <p className="mt-1 font-mono text-xl font-bold tabular-nums text-emerald-300">
                    {snap.viewSignalsSent}
                  </p>
                </div>
                <div className="rounded-xl border border-[#1E2636] bg-[#0D111A] p-3">
                  <p className="text-[10px] text-slate-400">Like/Sub Sent</p>
                  <p className="mt-1 font-mono text-xl font-bold tabular-nums text-emerald-300">
                    {snap.socialSignalsSent}
                  </p>
                  <p className="text-[9px] text-slate-500">Local IndexedDB</p>
                </div>
              </div>

              {/* Firewall Self-Test */}
              <div className="rounded-xl border border-[#1E2636] bg-[#0D111A] p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-semibold text-slate-100">
                      Test Outgoing Firewall
                    </p>
                    <p className="text-[11px] text-slate-400">
                      Fires a simulated watchtime ping to youtube.com
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleTestFirewall}
                    disabled={testing}
                    data-testid="test-firewall-btn"
                    className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-amber-500/20 border border-amber-500/45 px-3 text-xs font-semibold text-amber-200 hover:bg-amber-500/30 disabled:opacity-50 cursor-pointer shrink-0"
                  >
                    <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{testing ? 'Testing…' : 'Test Firewall Now'}</span>
                  </button>
                </div>

                {testResult && (
                  <div
                    data-testid="firewall-test-result"
                    className={`rounded-lg border px-3 py-2 text-xs ${
                      testResult.blocked
                        ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                        : 'border-rose-500/40 bg-rose-500/10 text-rose-200'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 font-semibold">
                      {testResult.blocked ? (
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-300 shrink-0" />
                      ) : (
                        <ShieldOff className="h-3.5 w-3.5 text-rose-300 shrink-0" />
                      )}
                      <span>
                        {testResult.blocked
                          ? `KILLED BEFORE YOUTUBE • ${testResult.bytesSent} bytes sent`
                          : 'Request was not blocked'}
                      </span>
                    </div>
                    <p className="mt-1 font-mono text-[10px] text-slate-300 break-all">
                      {testResult.url}
                    </p>
                  </div>
                )}
              </div>

              {/* Live Packet Audit Feed */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold text-slate-200">
                    Live Packet Audit Feed
                  </p>
                  <span className="text-[10px] font-mono text-slate-500">
                    Last {snap.feed.length} / 15
                  </span>
                </div>

                {snap.feed.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-[#1E2636] bg-[#0D111A] p-4 text-center text-xs text-slate-400">
                    No outgoing packets intercepted yet. Tap &ldquo;Test Firewall Now&rdquo; or play any video.
                  </div>
                ) : (
                  <ul className="space-y-1.5" data-testid="packet-audit-feed">
                    {snap.feed.map((item) => (
                      <li
                        key={item.id}
                        className={`rounded-xl border px-3 py-2 text-[11px] ${
                          item.status === 'BLOCKED'
                            ? 'border-amber-500/35 bg-amber-500/10'
                            : 'border-[#1E2636] bg-[#0D111A]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`font-mono text-[10px] font-semibold ${
                              item.status === 'BLOCKED' ? 'text-amber-300' : 'text-emerald-300'
                            }`}
                          >
                            {item.status === 'BLOCKED'
                              ? '🛑 KILLED VIEW/TRACKING SIGNAL'
                              : item.status === 'RAW_MEDIA_CDN'
                                ? '✅ RAW MEDIA CDN - 0 VIEWS'
                                : '✅ SAFE PROXY'}
                          </span>
                          <span className="font-mono text-[10px] text-slate-500">
                            {item.channel.toUpperCase()} · {formatClock(item.timestamp)}
                            {item.status === 'BLOCKED' ? ' · 0B' : ''}
                          </span>
                        </div>
                        <p className="mt-1 font-mono text-[10px] text-slate-300 break-all">
                          {item.url}
                        </p>
                        <p className="mt-0.5 text-[10px] text-slate-400">{item.reason}</p>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>

            <div className="border-t border-[#1E2636] px-5 py-3 text-[11px] text-slate-400 flex items-center justify-between">
              <span>Policy: no-referrer · credentials: omit</span>
              <span className="font-mono text-emerald-300">Active</span>
            </div>
          </aside>
        </div>,
        document.body
      )}
    </>
  );
}
