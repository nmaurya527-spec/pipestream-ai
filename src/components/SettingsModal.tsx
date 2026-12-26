import { useRef, useState } from 'react';
import {
  Activity,
  BatteryCharging,
  Download,
  ShieldCheck,
  Sparkles,
  Upload,
  X,
  RotateCcw,
} from 'lucide-react';
import {
  ALL_SPONSOR_CATEGORIES,
  DEFAULT_INSTANCES,
  type AppSettings,
  type BackupPayload,
  type SponsorCategory,
  type WatchProfile,
} from '../types/pipestream';
import { CATEGORY_META } from '../utils/sponsorBlock';
import { normalizeInstanceUrl } from '../utils/proxyValidation';
import { pingInstance } from '../services/pipedApi';
import { createBackupPayload, parseBackupPayload } from '../services/storage';
import { PWAInstallButton } from './PWAInstallButton';

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  settings: AppSettings;
  profile: WatchProfile;
  blockedShortsCount: number;
  aiConfigured: boolean;
  onUpdateSettings: (next: AppSettings) => void;
  onImportBackup: (payload: BackupPayload) => void;
  onResetAllData: () => void;
}

export function SettingsModal({
  open,
  onClose,
  settings,
  profile,
  blockedShortsCount,
  aiConfigured,
  onUpdateSettings,
  onImportBackup,
  onResetAllData,
}: SettingsModalProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [customDraft, setCustomDraft] = useState(settings.customInstanceUrl);
  const [customError, setCustomError] = useState<string | null>(null);
  const [pingResults, setPingResults] = useState<Record<string, { ok: boolean; latencyMs?: number; loading?: boolean }>>({});
  const [backupMessage, setBackupMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  if (!open) return null;

  const update = <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => {
    onUpdateSettings({ ...settings, [key]: value });
  };

  const toggleSponsorCategory = (cat: SponsorCategory) => {
    onUpdateSettings({
      ...settings,
      sponsorCategories: {
        ...settings.sponsorCategories,
        [cat]: !settings.sponsorCategories[cat],
      },
    });
  };

  const handleSaveCustomInstance = () => {
    const trimmed = customDraft.trim();
    if (!trimmed) {
      update('customInstanceUrl', '');
      setCustomError(null);
      return;
    }
    const normalized = normalizeInstanceUrl(trimmed);
    if (!normalized) {
      setCustomError('Enter a valid public HTTPS/HTTP Piped or Invidious URL (private/youtube URLs blocked).');
      return;
    }
    setCustomError(null);
    onUpdateSettings({
      ...settings,
      customInstanceUrl: normalized,
      activeInstanceUrl: normalized,
    });
  };

  const handlePing = async (url: string, type: 'builtin' | 'piped' | 'invidious') => {
    setPingResults((prev) => ({ ...prev, [url]: { ok: false, loading: true } }));
    const res = await pingInstance(url, type);
    setPingResults((prev) => ({
      ...prev,
      [url]: { ok: res.ok, latencyMs: res.latencyMs, loading: false },
    }));
  };

  const handleExport = () => {
    const payload = createBackupPayload(settings, profile);
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `pipestream-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setBackupMessage({ type: 'ok', text: 'Backup exported as JSON file.' });
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseBackupPayload(text);
      if (!parsed.ok) {
        setBackupMessage({ type: 'err', text: parsed.error });
      } else {
        onImportBackup(parsed.data);
        setCustomDraft(parsed.data.settings.customInstanceUrl);
        setBackupMessage({
          type: 'ok',
          text: `Restored ${parsed.data.profile.subscriptions.length} subscriptions, ${parsed.data.profile.playlists.length} playlists, and settings.`,
        });
      }
    } catch {
      setBackupMessage({ type: 'err', text: 'Failed to read backup file.' });
    } finally {
      e.target.value = '';
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
    >
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[#1E2636] bg-[#0D111A]">
        {/* Header */}
        <div className="flex items-center justify-between gap-4 border-b border-[#1E2636] px-5 py-4">
          <div>
            <h2 id="settings-modal-title" className="text-lg font-bold text-slate-100">
              Settings
            </h2>
            <p className="text-xs text-slate-400">
              API servers, SponsorBlock, No-Shorts filter, battery mode &amp; local backups
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="flex h-10 w-10 items-center justify-center rounded-xl text-slate-400 hover:bg-[#131926] hover:text-slate-100 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-5 space-y-7">
          {/* 1. API Instance Switcher */}
          <section className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-sm font-semibold text-slate-100">API Instance Switcher</h3>
              <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.autoFallback}
                  onChange={(e) => update('autoFallback', e.target.checked)}
                  className="h-4 w-4 rounded accent-sky-400"
                />
                Auto-fallback
              </label>
            </div>
            <p className="text-xs text-slate-400">
              Selecting an Invidious or Piped server resolves live streams <strong className="text-slate-200">directly from your device IP</strong> (Invidious muxed &amp; synced MP4+M4A, Piped native HLS <span className="font-mono text-slate-300">.m3u8</span>, then <span className="font-mono text-slate-300">itag=18</span> with a 12s hotspot timeout — zero dead <span className="font-mono text-slate-300">itag=22</span>, zero youtube.com embeds). Built-in Multi-Engine uses <span className="font-mono text-slate-300">/api/stream</span> first and falls back automatically.
            </p>

            <div className="space-y-2">
              {DEFAULT_INSTANCES.map((inst) => {
                const ping = pingResults[inst.url];
                const isActive = settings.activeInstanceUrl === inst.url;
                return (
                  <div
                    key={inst.url}
                    className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 ${
                      isActive
                        ? 'border-sky-500/60 bg-sky-500/10'
                        : 'border-[#1E2636] bg-[#07090E]'
                    }`}
                  >
                    <label className="flex flex-1 items-center gap-3 min-w-0 cursor-pointer">
                      <input
                        type="radio"
                        name="api-instance"
                        checked={isActive}
                        onChange={() => update('activeInstanceUrl', inst.url)}
                        className="h-4 w-4 accent-sky-400 shrink-0"
                      />
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-100 truncate">
                          {inst.label}
                        </p>
                        <p className="font-mono text-[11px] text-slate-400 truncate">
                          {inst.url}
                        </p>
                      </div>
                    </label>
                    <div className="flex items-center gap-2 shrink-0">
                      {ping && !ping.loading && (
                        <span
                          className={`font-mono text-[11px] tabular-nums ${
                            ping.ok ? 'text-emerald-400' : 'text-amber-400'
                          }`}
                        >
                          {ping.ok ? `${ping.latencyMs}ms` : 'Down'}
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => void handlePing(inst.url, inst.type)}
                        className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-[#1E2636] bg-[#131926] px-2.5 text-[11px] text-slate-300 hover:text-white cursor-pointer"
                      >
                        <Activity className="h-3 w-3" />
                        {ping?.loading ? 'Testing…' : 'Test'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Custom URL */}
            <div className="pt-1">
              <label htmlFor="custom-instance-url" className="block text-xs font-medium text-slate-300 mb-1.5">
                Custom Piped or Invidious Instance URL
              </label>
              <div className="flex gap-2">
                <input
                  id="custom-instance-url"
                  type="url"
                  value={customDraft}
                  onChange={(e) => setCustomDraft(e.target.value)}
                  placeholder="https://your-instance.example.com"
                  className="flex-1 min-h-[40px] rounded-xl border border-[#1E2636] bg-[#07090E] px-3 font-mono text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handleSaveCustomInstance}
                  className="min-h-[40px] rounded-xl bg-[#131926] border border-[#1E2636] px-4 text-xs font-medium text-slate-100 hover:border-sky-400/50 cursor-pointer"
                >
                  Apply
                </button>
              </div>
              {customError && <p className="mt-1.5 text-xs text-amber-300">{customError}</p>}
            </div>
          </section>

          {/* 2. AI Video Copilot Status */}
          <section className="rounded-xl border border-[#1E2636] bg-[#07090E] p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
                <Sparkles className="h-4 w-4 text-violet-400" />
                <span>AI Video Copilot</span>
              </div>
              <span className="text-xs text-slate-300">
                {aiConfigured ? 'Ready via server Gemini API' : 'Server key not set'}
              </span>
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">
              Powered securely by the built-in server-side Gemini API. Choose your default response style below.
            </p>
            <div className="flex items-center gap-2 pt-1">
              <span className="text-xs text-slate-400">Default language:</span>
              <button
                type="button"
                onClick={() => update('aiLanguage', 'hinglish')}
                className={`rounded-lg px-2.5 py-1 text-xs font-medium cursor-pointer ${
                  settings.aiLanguage === 'hinglish'
                    ? 'bg-violet-500/20 text-violet-300 border border-violet-500/40'
                    : 'border border-[#1E2636] text-slate-400 hover:text-slate-200'
                }`}
              >
                Hinglish
              </button>
              <button
                type="button"
                onClick={() => update('aiLanguage', 'english')}
                className={`rounded-lg px-2.5 py-1 text-xs font-medium cursor-pointer ${
                  settings.aiLanguage === 'english'
                    ? 'bg-violet-500/20 text-violet-300 border border-violet-500/40'
                    : 'border border-[#1E2636] text-slate-400 hover:text-slate-200'
                }`}
              >
                English
              </button>
            </div>
          </section>

          {/* 3. SponsorBlock */}
          <section className="space-y-3">
            <ToggleRow
              title="SponsorBlock Auto-Skip"
              description="Automatically jumps past sponsorships, reminders, intros, and filler using sponsor.ajay.app."
              checked={settings.sponsorBlockEnabled}
              onChange={(checked) => update('sponsorBlockEnabled', checked)}
            />
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {ALL_SPONSOR_CATEGORIES.map((cat) => (
                <label
                  key={cat}
                  className="flex items-center justify-between gap-2 rounded-xl border border-[#1E2636] bg-[#07090E] px-3 py-2.5 cursor-pointer"
                >
                  <span className="flex items-center gap-2 text-xs text-slate-200">
                    <span
                      className="h-2.5 w-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: CATEGORY_META[cat].color }}
                      aria-hidden="true"
                    />
                    {CATEGORY_META[cat].label}
                  </span>
                  <input
                    type="checkbox"
                    checked={settings.sponsorCategories[cat]}
                    disabled={!settings.sponsorBlockEnabled}
                    onChange={() => toggleSponsorCategory(cat)}
                    className="h-4 w-4 accent-sky-400"
                  />
                </label>
              ))}
            </div>
          </section>

          {/* 4. Dislikes, DeArrow & No-Shorts */}
          <section className="space-y-3 border-t border-[#1E2636] pt-5">
            <ToggleRow
              title="Return YouTube Dislike Counts"
              description="Displays community dislike estimates and like-to-dislike ratios via returnyoutubedislikeapi.com."
              checked={settings.returnDislikesEnabled}
              onChange={(checked) => update('returnDislikesEnabled', checked)}
            />
            <ToggleRow
              title="DeArrow Anti-Clickbait Titles"
              description="Replaces shouting ALL-CAPS clickbait titles with calm, accurate community titles."
              checked={settings.deArrowEnabled}
              onChange={(checked) => update('deArrowEnabled', checked)}
            />
            <ToggleRow
              title="Strict No-Shorts Filter"
              description={`Removes videos under 65s, vertical clips, #shorts tags, and /shorts/ links on Home & Up Next. Matching Shorts remain allowed inside Search Results. (${blockedShortsCount} blocked this session)`}
              checked={settings.strictNoShorts}
              onChange={(checked) => update('strictNoShorts', checked)}
            />
          </section>

          {/* 5. Battery & Playback */}
          <section className="space-y-3 border-t border-[#1E2636] pt-5">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
              <BatteryCharging className="h-4 w-4 text-emerald-400" />
              <span>Battery &amp; Playback</span>
            </div>
            <ToggleRow
              title="Ultra Battery Saver Mode"
              description="Disables UI transitions and animations completely for maximum OLED battery endurance."
              checked={settings.batterySaverMode}
              onChange={(checked) => update('batterySaverMode', checked)}
            />
            <ToggleRow
              title="Smart Hotspot Data Saver"
              description="Automatically caps streams at 360p and sets preload=none when live ping exceeds 200ms or download speed drops below 1.2 Mbps."
              checked={settings.hotspotSaverEnabled !== false}
              onChange={(checked) => update('hotspotSaverEnabled', checked)}
            />
            <ToggleRow
              title="Prefer Audio-Only on Launch"
              description="Opens videos with video decoding off to save mobile data and battery."
              checked={settings.preferAudioOnly}
              onChange={(checked) => update('preferAudioOnly', checked)}
            />
            <div className="flex items-center justify-between gap-4 rounded-xl border border-[#1E2636] bg-[#07090E] px-3.5 py-2.5">
              <div>
                <p className="text-xs font-semibold text-slate-100">Default Video Quality</p>
                <p className="text-[11px] text-slate-400">Pick 144p Data Saver for minimal bandwidth.</p>
              </div>
              <select
                aria-label="Default video quality"
                value={settings.defaultQuality}
                onChange={(e) => update('defaultQuality', e.target.value)}
                className="min-h-[36px] rounded-lg border border-[#1E2636] bg-[#131926] px-2.5 text-xs text-slate-100 focus:border-sky-400 focus:outline-none"
              >
                <option value="144p">144p Data Saver</option>
                <option value="240p">240p</option>
                <option value="360p">360p</option>
                <option value="480p">480p</option>
                <option value="720p">720p HD</option>
                <option value="1080p">1080p Full HD</option>
              </select>
            </div>
          </section>

          {/* 6. Backup & PWA */}
          <section className="space-y-3 border-t border-[#1E2636] pt-5">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
              <ShieldCheck className="h-4 w-4 text-sky-400" />
              <span>Local Backup &amp; PWA</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleExport}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-[#1E2636] bg-[#131926] px-3.5 text-xs font-medium text-slate-100 hover:border-sky-400/50 cursor-pointer"
              >
                <Download className="h-4 w-4 text-sky-400" />
                Export JSON Backup
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-[#1E2636] bg-[#131926] px-3.5 text-xs font-medium text-slate-100 hover:border-sky-400/50 cursor-pointer"
              >
                <Upload className="h-4 w-4 text-emerald-400" />
                Import JSON Backup
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="application/json,.json"
                onChange={(e) => void handleImportFile(e)}
                className="hidden"
              />
              <PWAInstallButton />
            </div>

            {backupMessage && (
              <p
                className={`text-xs ${
                  backupMessage.type === 'ok' ? 'text-emerald-400' : 'text-amber-300'
                }`}
              >
                {backupMessage.text}
              </p>
            )}

            <div className="pt-2 flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={onResetAllData}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-red-500/30 bg-red-500/10 px-3 text-xs font-medium text-red-300 hover:bg-red-500/20 cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Reset Local Data &amp; Settings
              </button>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#1E2636] px-3 py-1 text-[11px] font-medium signature-badge">
                <span className="signature-text">⚡ Made by Ansh Maurya</span>
              </span>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

function ToggleRow({
  title,
  description,
  checked,
  onChange,
}: {
  title: string;
  description: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex items-start justify-between gap-4 rounded-xl border border-[#1E2636] bg-[#07090E] px-3.5 py-3 cursor-pointer">
      <div>
        <p className="text-xs font-semibold text-slate-100">{title}</p>
        <p className="mt-0.5 text-[11px] leading-relaxed text-slate-400">{description}</p>
      </div>
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 h-4 w-4 shrink-0 accent-sky-400"
      />
    </label>
  );
}
