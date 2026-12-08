import { api, errorMessage } from './api';

function toBase64(bytes: ArrayBuffer | Uint8Array): string {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = '';
  for (const byte of view) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromBase64(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

export interface EncryptedFile {
  data: ArrayBuffer;
  key: string;
  iv: string;
}

export async function encryptFile(file: Blob): Promise<EncryptedFile> {
  if (!crypto.subtle) {
    throw new Error('Cross-device sharing requires HTTPS (or localhost) for encryption.');
  }
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    key,
    await file.arrayBuffer(),
  );
  const rawKey = await crypto.subtle.exportKey('raw', key);
  return { data, key: toBase64(rawKey), iv: toBase64(iv) };
}

export async function decryptFile(data: ArrayBuffer, key: string, iv: string, mime: string): Promise<Blob> {
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    fromBase64(key) as BufferSource,
    { name: 'AES-GCM' },
    false,
    ['decrypt'],
  );
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: fromBase64(iv) as BufferSource },
    cryptoKey,
    data,
  );
  return new Blob([plain], { type: mime || 'application/octet-stream' });
}

export async function uploadRelay(options: {
  channelId: string;
  name: string;
  mime: string;
  data: ArrayBuffer;
}): Promise<{ relayId: string; expiresAt: number }> {
  const params = new URLSearchParams({
    channelId: options.channelId,
    name: options.name,
    mime: options.mime,
  });
  const response = await fetch(`/api/relay?${params.toString()}`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'content-type': 'application/octet-stream' },
    body: options.data,
  });
  if (!response.ok) {
    const parsed = await response.json().catch(() => null);
    throw new Error(
      parsed && typeof parsed.error === 'string' ? parsed.error : `Upload failed (${response.status})`,
    );
  }
  return response.json();
}

export async function downloadRelay(relayId: string): Promise<ArrayBuffer> {
  const response = await fetch(`/api/relay/${relayId}`, { credentials: 'include' });
  if (!response.ok) {
    const parsed = await response.json().catch(() => null);
    throw new Error(
      parsed && typeof parsed.error === 'string'
        ? parsed.error
        : `Temporary file is unavailable (${response.status})`,
    );
  }
  return response.arrayBuffer();
}

export { errorMessage, api };
