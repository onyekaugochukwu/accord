export interface StoredAttachment {
  sha256: string;
  name: string;
  mime: string;
  size: number;
  relayId?: string;
  relayKey?: string;
  relayIv?: string;
  relayExpiresAt?: number;
}

const DB_NAME = 'accord-files';
const STORE = 'files';

function hasOpfs(): boolean {
  return typeof navigator !== 'undefined' && Boolean(navigator.storage?.getDirectory);
}

function idbOpen(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB unavailable'));
  });
}

async function idbPut(key: string, file: Blob): Promise<void> {
  const db = await idbOpen();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(file, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Could not store file'));
  });
  db.close();
}

async function idbGet(key: string): Promise<Blob | undefined> {
  const db = await idbOpen();
  const result = await new Promise<Blob | undefined>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly');
    const request = tx.objectStore(STORE).get(key);
    request.onsuccess = () => resolve(request.result as Blob | undefined);
    request.onerror = () => reject(request.error ?? new Error('Could not read file'));
  });
  db.close();
  return result;
}

async function opfsDir(): Promise<FileSystemDirectoryHandle> {
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle('accord-attachments', { create: true });
}

function toHex(buffer: ArrayBuffer): string {
  return [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function keyFor(buffer: ArrayBuffer): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    return toHex(await crypto.subtle.digest('SHA-256', buffer));
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return `local-${toHex(bytes.buffer)}`;
}

export async function storeLocalFile(file: File): Promise<StoredAttachment> {
  if (file.size > 100 * 1024 * 1024) {
    throw new Error('Chat attachments are limited to 100 MB in this prototype');
  }
  const buffer = await file.arrayBuffer();
  const key = await keyFor(buffer);
  let stored = false;

  if (hasOpfs()) {
    try {
      const dir = await opfsDir();
      const handle = await dir.getFileHandle(key, { create: true });
      const writable = await handle.createWritable();
      await writable.write(buffer);
      await writable.close();
      stored = true;
    } catch {
      stored = false;
    }
  }

  if (!stored) {
    try {
      await idbPut(key, file);
      stored = true;
    } catch {
      throw new Error(
        'This browser cannot store local attachments. Use HTTPS/localhost or a browser with IndexedDB.',
      );
    }
  }

  return { sha256: key, name: file.name, mime: file.type || 'application/octet-stream', size: file.size };
}

async function readLocal(key: string): Promise<Blob | null> {
  if (hasOpfs()) {
    try {
      const dir = await opfsDir();
      const handle = await dir.getFileHandle(key);
      return await handle.getFile();
    } catch {
    }
  }
  try {
    return (await idbGet(key)) ?? null;
  } catch {
    return null;
  }
}

export async function readLocalBlob(key: string): Promise<Blob | null> {
  return readLocal(key);
}

export async function hasLocalFile(key: string | null | undefined): Promise<boolean> {
  if (!key) return false;
  return (await readLocal(key)) !== null;
}

export async function openLocalFile(key: string, name: string): Promise<boolean> {
  const file = await readLocal(key);
  if (!file) return false;
  const url = URL.createObjectURL(file);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
  return true;
}

export function opfsSupported(): boolean {
  return hasOpfs();
}
