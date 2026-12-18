// Read-only access to attachments from before Accord stored files on the server. Those files exist
// only in the sender's browser, so the sender can still open them from here.

const DB_NAME = 'accord-files';
const STORE = 'files';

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

async function readLocal(key: string): Promise<Blob | null> {
  try {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle('accord-attachments');
    return await (await dir.getFileHandle(key)).getFile();
  } catch {
    // not in OPFS; older or plain-HTTP sessions used IndexedDB
  }
  try {
    return (await idbGet(key)) ?? null;
  } catch {
    return null;
  }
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
