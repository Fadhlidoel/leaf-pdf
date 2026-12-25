import type { RecentFileEntry, RecordRecentFileInput } from './types.ts';

const DB_NAME = 'leafpdf-local';
const DB_VERSION = 1;
const STORE_NAME = 'recent-files';
const MAX_STORED_ENTRIES = 30;
const MAX_CACHED_FILE_BYTES = 25 * 1024 * 1024; // 25 MB safety cap per cached copy

interface StoredRecentFileRecord extends RecentFileEntry {
  data?: Uint8Array;
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('Penyimpanan lokal IndexedDB tidak tersedia di browser ini.'));
      return;
    }

    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        store.createIndex('lastOpenedAt', 'lastOpenedAt', { unique: false });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error('Gagal membuka penyimpanan riwayat lokal.'));
  });
}

function buildEntryId(name: string): string {
  return name.trim().toLowerCase();
}

function toPublicEntry(record: StoredRecentFileRecord): RecentFileEntry {
  return {
    id: record.id,
    name: record.name,
    size: record.size,
    numPages: record.numPages,
    lastOpenedAt: record.lastOpenedAt,
    hasLocalCopy: Boolean(record.hasLocalCopy && record.data && record.data.byteLength > 0),
    path: record.path,
    location: record.location,
  };
}

export async function listRecentFiles(limit?: number): Promise<RecentFileEntry[]> {
  const db = await openDatabase();
  try {
    const records = await new Promise<StoredRecentFileRecord[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => resolve((req.result as StoredRecentFileRecord[]) ?? []);
      req.onerror = () =>
        reject(req.error ?? new Error('Gagal membaca daftar riwayat file lokal.'));
    });

    const sorted = records
      .sort((a, b) => b.lastOpenedAt - a.lastOpenedAt)
      .map(toPublicEntry);

    return typeof limit === 'number' ? sorted.slice(0, limit) : sorted;
  } finally {
    db.close();
  }
}

export async function recordRecentFile(
  input: RecordRecentFileInput,
  storeLocalCopy = true,
): Promise<void> {
  const db = await openDatabase();
  try {
    const id = buildEntryId(input.name);
    const shouldCacheBytes =
      storeLocalCopy &&
      input.data !== undefined &&
      input.data.byteLength > 0 &&
      input.data.byteLength <= MAX_CACHED_FILE_BYTES;

    const record: StoredRecentFileRecord = {
      id,
      name: input.name,
      size: input.size,
      numPages: input.numPages,
      lastOpenedAt: Date.now(),
      hasLocalCopy: shouldCacheBytes,
      path: input.path,
      location: input.location,
      data: shouldCacheBytes && input.data ? new Uint8Array(input.data) : undefined,
    };

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(record);

      const getAllReq = store.getAll();
      getAllReq.onsuccess = () => {
        const all = ((getAllReq.result as StoredRecentFileRecord[]) ?? []).sort(
          (a, b) => b.lastOpenedAt - a.lastOpenedAt,
        );
        for (const stale of all.slice(MAX_STORED_ENTRIES)) {
          store.delete(stale.id);
        }
      };

      tx.oncomplete = () => resolve();
      tx.onerror = () =>
        reject(tx.error ?? new Error('Gagal menyimpan file ke riwayat lokal.'));
    });
  } finally {
    db.close();
  }
}

export async function getRecentFileData(id: string): Promise<Uint8Array | null> {
  const db = await openDatabase();
  try {
    const record = await new Promise<StoredRecentFileRecord | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(id);
      req.onsuccess = () => resolve(req.result as StoredRecentFileRecord | undefined);
      req.onerror = () =>
        reject(req.error ?? new Error('Gagal membaca salinan file dari riwayat lokal.'));
    });

    if (!record || !record.data || record.data.byteLength === 0) {
      return null;
    }

    return new Uint8Array(record.data);
  } finally {
    db.close();
  }
}

export async function removeRecentFile(id: string): Promise<void> {
  const db = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () =>
        reject(tx.error ?? new Error('Gagal menghapus file dari riwayat lokal.'));
    });
  } finally {
    db.close();
  }
}

export async function clearRecentFiles(): Promise<void> {
  const db = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () =>
        reject(tx.error ?? new Error('Gagal menghapus seluruh riwayat file lokal.'));
    });
  } finally {
    db.close();
  }
}
