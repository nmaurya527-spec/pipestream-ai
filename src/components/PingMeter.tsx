import { useCallback, useEffect, useRef, useState } from 'react';
import { Gauge, Zap, CheckCircle2, Loader2, Wifi } from 'lucide-react';
import { BUILTIN_ENGINE_URL } from '../types/pipestream';

interface RouteCheckResult {
  url: string;
  label: string;
  type: 'builtin' | 'piped' | 'invidious';
  ok: boolean;
  latencyMs: number;
}

export interface NetworkTelemetry {
  devicePingMs: number | null;
  serverStreamPingMs: number | null;
  speedMbps: number | null;
  isHotspotSlow: boolean;
  isOffline: boolean;
}

interface PingMeterProps {
  activeInstanceUrl: string;
  onSelectInstance: (url: string) => void;
  boostSignal?: number;
  onNetworkStats?: (stats: NetworkTelemetry) => void;
}

function formatSpeed(kbps: number | null): string {
  if (kbps === null || !Number.isFinite(kbps) || kbps <= 0) return 'Measuring…';
  if (kbps >= 1024) return `${(kbps / 1024).toFixed(1)} Mbps`;
  return `${Math.round(kbps)} KB/s`;
}

export function PingMeter({
  activeInstanceUrl,
  onSelectInstance,
  boostSignal = 0,
  onNetworkStats,
}: PingMeterProps) {
  const [open, setOpen] = useState(false);
  const [devicePingMs, setDevicePingMs] = useState<number | null>(null);
  const [streamPingMs, setStreamPingMs] = useState<number | null>(null);
  const [speedKbps, setSpeedKbps] = useState<number | null>(null);
  const [isOffline, setIsOffline] = useState(false);
  const [engineLabel, setEngineLabel] = useState('Built-in Multi-Engine');
  const [boosting, setBoosting] = useState(false);
  const [routes, setRoutes] = useState<RouteCheckResult[]>([]);
  const [boostMsg, setBoostMsg] = useState<string | null>(null);

  const popoverRef = useRef<HTMLDivElement>(null);
  const samplesRef = useRef<number[]>([]);

  const measurePing = useCallback(async () => {
    const t0 = performance.now();
    try {
      const qs = new URLSearchParams({ t: String(Date.now()) });
      if (activeInstanceUrl.startsWith('http')) qs.set('engine', activeInstanceUrl);
      const res = await fetch(`/api/ping?${qs.toString()}`, { cache: 'no-store' });
      if (!res.ok) throw new Error('Ping error');
      const data = (await res.json()) as {
        engine?: string;
        upstreamLatencyMs?: number;
      };
      const rawRtt = Math.max(1, Math.round(performance.now() - t0));

      // Real 5-sample moving average (zero Math.random!)
      samplesRef.current = [...samplesRef.current.slice(-4), rawRtt];
      const avg = Math.round(
        samplesRef.current.reduce((a, b) => a + b, 0) / samplesRef.current.length
      );

      setDevicePingMs(avg);
      setStreamPingMs(
        typeof data.upstreamLatencyMs === 'number'
          ? Math.max(0, Math.round(data.upstreamLatencyMs))
          : 0
      );
      setIsOffline(false);

      if (activeInstanceUrl === BUILTIN_ENGINE_URL) {
        setEngineLabel(data.engine || 'Built-in Multi-Engine (Innertube + ytdl-core)');
      } else {
        setEngineLabel(activeInstanceUrl.replace(/^https?:\/\//, ''));
      }

      const mbps = speedKbps !== null ? speedKbps / 1024 : null;
      onNetworkStats?.({
        devicePingMs: avg,
        serverStreamPingMs: typeof data.upstreamLatencyMs === 'number' ? data.upstreamLatencyMs : 0,
        speedMbps: mbps,
        isHotspotSlow: avg > 200 || (mbps !== null && mbps < 1.2),
        isOffline: false,
      });
    } catch {
      setIsOffline(true);
      setDevicePingMs(null);
      onNetworkStats?.({
        devicePingMs: null,
        serverStreamPingMs: null,
        speedMbps: null,
        isHotspotSlow: true,
        isOffline: true,
      });
    }
  }, [activeInstanceUrl, onNetworkStats, speedKbps]);

  // Real chunk download speed test (64KB payload with cache: 'no-store')
  const measureSpeed = useCallback(async () => {
    const t0 = performance.now();
    try {
      const res = await fetch(`/api/speedtest?t=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) return;
      const buf = await res.arrayBuffer();
      const elapsedSec = Math.max(0.001, (performance.now() - t0) / 1000);
      const kbps = buf.byteLength / 1024 / elapsedSec;
      const cappedKbps = Math.min(kbps, 250000); // guard absurd sub-ms localhost division spikes
      setSpeedKbps(cappedKbps);
    } catch {
      // keep previous speed
    }
  }, []);

  useEffect(() => {
    void measurePing();
    void measureSpeed();
    const pingId = setInterval(() => {
      if (document.visibilityState === 'visible') {
        void measurePing();
      }
    }, 5000);
    const speedId = setInterval(() => {
      if (document.visibilityState === 'visible') {
        void measureSpeed();
      }
    }, 30000);
    return () => {
      clearInterval(pingId);
      clearInterval(speedId);
    };
  }, [measurePing, measureSpeed]);

  // Close popover on outside click or Escape key
  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', onClick);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onClick);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const handleBoostRoute = useCallback(async () => {
    setBoosting(true);
    setBoostMsg(null);
    try {
      await Promise.all([measureSpeed(), measurePing()]);
      const res = await fetch(`/api/ping?routes=1&t=${Date.now()}`, { cache: 'no-store' });
      const data = (await res.json()) as { routes?: RouteCheckResult[] };
      const list = Array.isArray(data.routes) ? data.routes : [];
      setRoutes(list);
      const healthy = list.filter((r) => r.ok).sort((a, b) => a.latencyMs - b.latencyMs);
      if (healthy.length > 0) {
        const fastest = healthy[0];
        onSelectInstance(fastest.url);
        setBoostMsg(`Fastest engine active: ${fastest.label} (${fastest.latencyMs}ms)`);
      } else {
        onSelectInstance(BUILTIN_ENGINE_URL);
        setBoostMsg('Kept Built-in Multi-Engine active.');
      }
    } catch {
      setBoostMsg('Could not re-test routes right now.');
    } finally {
      setBoosting(false);
    }
  }, [measurePing, measureSpeed, onSelectInstance]);

  useEffect(() => {
    if (boostSignal > 0) {
      setOpen(true);
      void handleBoostRoute();
    }
  }, [boostSignal, handleBoostRoute]);

  const statusColor = isOffline
    ? 'bg-red-500'
    : devicePingMs !== null && devicePingMs > 250
      ? 'bg-red-500'
      : devicePingMs !== null && devicePingMs > 120
        ? 'bg-amber-400'
        : 'bg-emerald-400';

  const statusText = isOffline
    ? 'Offline'
    : devicePingMs !== null
      ? `${devicePingMs}ms`
      : '…';

  const isHotspotSlow =
    devicePingMs !== null && (devicePingMs > 200 || (speedKbps !== null && speedKbps / 1024 < 1.2));

  return (
    <div ref={popoverRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => {
          setOpen((v) => !v);
          if (!open) void measureSpeed();
        }}
        aria-label={`Live server latency ${statusText}. Open route details`}
        aria-expanded={open}
        className="inline-flex h-9 items-center gap-1.5 rounded-full border border-[#1E2636] bg-[#0D111A] px-2.5 font-mono text-[11px] font-medium tabular-nums text-slate-200 hover:bg-[#131926] cursor-pointer whitespace-nowrap shrink-0"
      >
        <span className={`h-2 w-2 rounded-full ${statusColor}`} aria-hidden="true" />
        <span>{statusText}</span>
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Live server ping and download speed monitor"
          className="absolute right-0 top-11 z-40 w-80 rounded-2xl border border-[#1E2636] bg-[#0D111A] p-4 space-y-3 shadow-2xl"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-100">
              <Gauge className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
              <span>Real Ping &amp; Speed</span>
            </div>
            <span className="font-mono text-[11px] tabular-nums text-emerald-300">
              {isOffline ? 'Offline' : 'Live (no-store)'}
            </span>
          </div>

          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="rounded-xl border border-[#1E2636] bg-[#07090E] p-2">
              <p className="text-[10px] text-slate-400">Device→Srv</p>
              <p className="mt-0.5 font-mono text-xs font-semibold tabular-nums text-slate-100">
                {devicePingMs !== null ? `${devicePingMs}ms` : '—'}
              </p>
            </div>
            <div className="rounded-xl border border-[#1E2636] bg-[#07090E] p-2">
              <p className="text-[10px] text-slate-400">Srv→Stream</p>
              <p className="mt-0.5 font-mono text-xs font-semibold tabular-nums text-slate-100">
                {streamPingMs !== null ? `${streamPingMs}ms` : '—'}
              </p>
            </div>
            <div className="rounded-xl border border-[#1E2636] bg-[#07090E] p-2">
              <p className="text-[10px] text-slate-400">Speed</p>
              <p className="mt-0.5 font-mono text-[11px] font-semibold tabular-nums text-sky-300 truncate">
                {formatSpeed(speedKbps)}
              </p>
            </div>
          </div>

          {isHotspotSlow && (
            <div className="flex items-center gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200">
              <Wifi className="h-3.5 w-3.5 shrink-0" />
              <span>Hotspot Data Saver active (360p + HD Audio)</span>
            </div>
          )}

          <div className="rounded-xl border border-[#1E2636] bg-[#07090E] p-2.5 text-xs">
            <p className="text-[10px] text-slate-400">Active engine</p>
            <p className="mt-0.5 font-medium text-slate-100 truncate">{engineLabel}</p>
          </div>

          {routes.length > 0 && (
            <div className="space-y-1 max-h-40 overflow-y-auto">
              {routes.map((r) => (
                <div
                  key={r.url}
                  className="flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-[11px] hover:bg-[#131926]"
                >
                  <button
                    type="button"
                    onClick={() => onSelectInstance(r.url)}
                    className="flex items-center gap-1.5 text-left truncate text-slate-200 cursor-pointer"
                  >
                    {activeInstanceUrl === r.url && (
                      <CheckCircle2 className="h-3 w-3 text-sky-400 shrink-0" />
                    )}
                    <span className="truncate">{r.label}</span>
                  </button>
                  <span
                    className={`font-mono tabular-nums shrink-0 ${
                      r.ok ? 'text-emerald-400' : 'text-red-400'
                    }`}
                  >
                    {r.ok ? `${r.latencyMs}ms` : 'Down'}
                  </span>
                </div>
              ))}
            </div>
          )}

          {boostMsg && (
            <p className="text-[11px] text-emerald-300 leading-snug">{boostMsg}</p>
          )}

          <button
            type="button"
            disabled={boosting}
            onClick={() => void handleBoostRoute()}
            className="inline-flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-xl bg-sky-500 text-xs font-semibold text-[#07090E] hover:bg-sky-400 disabled:opacity-50 cursor-pointer"
          >
            {boosting ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>Testing latency &amp; speed…</span>
              </>
            ) : (
              <>
                <Zap className="h-3.5 w-3.5" />
                <span>Re-test &amp; Switch Fastest Engine</span>
              </>
            )}
          </button>
        </div>
      )}
    </div>
  );
}
