import {
  DEFAULT_INSTANCES,
  type AppSettings,
  type BackupPayload,
  type WatchProfile,
} from '../types/pipestream';
import { createDefaultSponsorCategories } from '../utils/sponsorBlock';
import { createEmptyWatchProfile } from '../utils/recommendation';
import { normalizeInstanceUrl } from '../utils/proxyValidation';

const SETTINGS_KEY = 'pipestream_settings_v1';
const PROFILE_KEY = 'pipestream_profile_v1';

export function createDefaultSettings(): AppSettings {
  return {
    activeInstanceUrl: DEFAULT_INSTANCES[0].url,
    customInstanceUrl: '',
    autoFallback: true,
    sponsorBlockEnabled: true,
    sponsorCategories: createDefaultSponsorCategories(),
    returnDislikesEnabled: true,
    deArrowEnabled: true,
    strictNoShorts: true,
    batterySaverMode: false,
    hotspotSaverEnabled: true,
    defaultQuality: '720p',
    preferAudioOnly: false,
    aiLanguage: 'hinglish',
  };
}

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return createDefaultSettings();
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    const base = createDefaultSettings();
    const isDeadMirror = (url?: string) =>
      Boolean(
        url &&
          (url.includes('chocolatemoo53') ||
            url.includes('nadeko') ||
            url.includes('adminforge') ||
            url === 'https://pipedapi.kavin.rocks' ||
            url === 'https://pipedapi.nosebs.ru')
      );
    const legacyDefault = isDeadMirror(parsed.activeInstanceUrl);
    return {
      ...base,
      ...parsed,
      activeInstanceUrl: legacyDefault
        ? base.activeInstanceUrl
        : parsed.activeInstanceUrl || base.activeInstanceUrl,
      customInstanceUrl: isDeadMirror(parsed.customInstanceUrl)
        ? ''
        : parsed.customInstanceUrl || '',
      sponsorCategories: {
        ...base.sponsorCategories,
        ...(parsed.sponsorCategories || {}),
      },
    };
  } catch {
    return createDefaultSettings();
  }
}

export function saveSettings(settings: AppSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage quota errors gracefully
  }
}

export function loadWatchProfile(): WatchProfile {
  try {
    const raw = localStorage.getItem(PROFILE_KEY);
    if (!raw) return createEmptyWatchProfile();
    const parsed = JSON.parse(raw) as Partial<WatchProfile>;
    const empty = createEmptyWatchProfile();
    return {
      history: Array.isArray(parsed.history) ? parsed.history : empty.history,
      subscriptions: Array.isArray(parsed.subscriptions) ? parsed.subscriptions : empty.subscriptions,
      subscriptionGroups: Array.isArray(parsed.subscriptionGroups) && parsed.subscriptionGroups.length > 0
        ? parsed.subscriptionGroups
        : empty.subscriptionGroups,
      likedVideoIds: Array.isArray(parsed.likedVideoIds) ? parsed.likedVideoIds : empty.likedVideoIds,
      likedVideos: Array.isArray(parsed.likedVideos) ? parsed.likedVideos : empty.likedVideos,
      dislikedVideoIds: Array.isArray(parsed.dislikedVideoIds) ? parsed.dislikedVideoIds : empty.dislikedVideoIds,
      blockedChannelIds: Array.isArray(parsed.blockedChannelIds) ? parsed.blockedChannelIds : empty.blockedChannelIds,
      blockedTopics: Array.isArray(parsed.blockedTopics) ? parsed.blockedTopics : empty.blockedTopics,
      watchLater: Array.isArray(parsed.watchLater) ? parsed.watchLater : empty.watchLater,
      playlists: Array.isArray(parsed.playlists) ? parsed.playlists : empty.playlists,
      channels: parsed.channels && typeof parsed.channels === 'object' ? parsed.channels : empty.channels,
    };
  } catch {
    return createEmptyWatchProfile();
  }
}

export function saveWatchProfile(profile: WatchProfile): void {
  try {
    localStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
  } catch {
    // ignore quota errors
  }
}

export function createBackupPayload(settings: AppSettings, profile: WatchProfile): BackupPayload {
  return {
    version: 2,
    exportedAt: new Date().toISOString(),
    settings,
    profile,
  };
}

export function parseBackupPayload(jsonText: string): { ok: true; data: BackupPayload } | { ok: false; error: string } {
  try {
    const parsed = JSON.parse(jsonText) as Partial<BackupPayload>;
    if (!parsed || typeof parsed !== 'object') {
      return { ok: false, error: 'Backup file must contain a JSON object.' };
    }
    if (!parsed.settings || !parsed.profile) {
      return { ok: false, error: 'Backup file is missing settings or profile sections.' };
    }
    const baseSettings = createDefaultSettings();
    const rawCustom = parsed.settings.customInstanceUrl || '';
    const safeCustom = rawCustom ? (normalizeInstanceUrl(rawCustom) ?? '') : '';

    const mergedSettings: AppSettings = {
      ...baseSettings,
      ...parsed.settings,
      customInstanceUrl: safeCustom,
      sponsorCategories: {
        ...baseSettings.sponsorCategories,
        ...(parsed.settings.sponsorCategories || {}),
      },
    };

    const emptyProfile = createEmptyWatchProfile();
    const mergedProfile: WatchProfile = {
      history: Array.isArray(parsed.profile.history) ? parsed.profile.history : emptyProfile.history,
      subscriptions: Array.isArray(parsed.profile.subscriptions) ? parsed.profile.subscriptions : emptyProfile.subscriptions,
      subscriptionGroups: Array.isArray(parsed.profile.subscriptionGroups) && parsed.profile.subscriptionGroups.length > 0
        ? parsed.profile.subscriptionGroups
        : emptyProfile.subscriptionGroups,
      likedVideoIds: Array.isArray(parsed.profile.likedVideoIds) ? parsed.profile.likedVideoIds : emptyProfile.likedVideoIds,
      likedVideos: Array.isArray(parsed.profile.likedVideos) ? parsed.profile.likedVideos : emptyProfile.likedVideos,
      dislikedVideoIds: Array.isArray(parsed.profile.dislikedVideoIds) ? parsed.profile.dislikedVideoIds : emptyProfile.dislikedVideoIds,
      blockedChannelIds: Array.isArray(parsed.profile.blockedChannelIds) ? parsed.profile.blockedChannelIds : emptyProfile.blockedChannelIds,
      blockedTopics: Array.isArray(parsed.profile.blockedTopics) ? parsed.profile.blockedTopics : emptyProfile.blockedTopics,
      watchLater: Array.isArray(parsed.profile.watchLater) ? parsed.profile.watchLater : emptyProfile.watchLater,
      playlists: Array.isArray(parsed.profile.playlists) ? parsed.profile.playlists : emptyProfile.playlists,
      channels:
        parsed.profile.channels && typeof parsed.profile.channels === 'object'
          ? parsed.profile.channels
          : emptyProfile.channels,
    };

    return {
      ok: true,
      data: {
        version: typeof parsed.version === 'number' ? parsed.version : 2,
        exportedAt: typeof parsed.exportedAt === 'string' ? parsed.exportedAt : new Date().toISOString(),
        settings: mergedSettings,
        profile: mergedProfile,
      },
    };
  } catch {
    return { ok: false, error: 'Invalid JSON syntax in backup file.' };
  }
}
