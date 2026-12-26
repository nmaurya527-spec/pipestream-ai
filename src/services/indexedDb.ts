import type { OfflineMediaRecord, SubscribedChannel } from '../types/pipestream';

const DB_NAME = 'pipestream-vault';
const DB_VERSION = 1;
const STORE_SUBS = 'subscriptions';
const STORE_OFFLINE = 'offlineMedia';

let dbPromise: Promise<IDBDatabase> | null = null;

function openVaultDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB unavailable'));
  }
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_SUBS)) {
          db.createObjectStore(STORE_SUBS, { keyPath: 'channelId' });
        }
        if (!db.objectStoreNames.contains(STORE_OFFLINE)) {
          db.createObjectStore(STORE_OFFLINE, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        dbPromise = null;
        reject(req.error || new Error('Failed to open IndexedDB'));
      };
    });
  }
  return dbPromise;
}

export async function idbSaveSubscriptions(subs: SubscribedChannel[]): Promise<void> {
  try {
    const db = await openVaultDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_SUBS, 'readwrite');
      const store = tx.objectStore(STORE_SUBS);
      store.clear();
      for (const s of subs) {
        store.put(s);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Graceful fallback when IndexedDB is restricted
  }
}

export async function idbLoadSubscriptions(): Promise<SubscribedChannel[] | null> {
  try {
    const db = await openVaultDb();
    return await new Promise<SubscribedChannel[]>((resolve, reject) => {
      const tx = db.transaction(STORE_SUBS, 'readonly');
      const req = tx.objectStore(STORE_SUBS).getAll();
      req.onsuccess = () => resolve((req.result as SubscribedChannel[]) || []);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function idbSaveOfflineMedia(record: OfflineMediaRecord): Promise<void> {
  const db = await openVaultDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_OFFLINE, 'readwrite');
    tx.objectStore(STORE_OFFLINE).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Failed to save offline media'));
  });
}

export async function idbGetOfflineMedia(id: string): Promise<OfflineMediaRecord | null> {
  try {
    const db = await openVaultDb();
    return await new Promise<OfflineMediaRecord | null>((resolve, reject) => {
      const tx = db.transaction(STORE_OFFLINE, 'readonly');
      const req = tx.objectStore(STORE_OFFLINE).get(id);
      req.onsuccess = () => resolve((req.result as OfflineMediaRecord) || null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function idbListOfflineMedia(): Promise<Array<Omit<OfflineMediaRecord, 'blob'>>> {
  try {
    const db = await openVaultDb();
    const all = await new Promise<OfflineMediaRecord[]>((resolve, reject) => {
      const tx = db.transaction(STORE_OFFLINE, 'readonly');
      const req = tx.objectStore(STORE_OFFLINE).getAll();
      req.onsuccess = () => resolve((req.result as OfflineMediaRecord[]) || []);
      req.onerror = () => reject(req.error);
    });
    return all
      .map(({ blob: _blob, ...meta }) => meta)
      .sort((a, b) => b.savedAt - a.savedAt);
  } catch {
    return [];
  }
}

export async function idbDeleteOfflineMedia(id: string): Promise<void> {
  const db = await openVaultDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_OFFLINE, 'readwrite');
    tx.objectStore(STORE_OFFLINE).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
