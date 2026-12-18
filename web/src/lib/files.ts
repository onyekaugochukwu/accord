import type { Citation } from '../types';
import { api, ApiError } from './api';
import { recordingHref } from './recording';
import { formatBytes, safeUrl } from './format';

export interface FileLimits {
  maxFileBytes: number;
  quotaBytes: number;
  usedBytes: number;
}

export interface UploadedFile {
  fileId: string;
  name: string;
  mime: string;
  size: number;
}

export function fileLimits(): Promise<FileLimits> {
  return api<FileLimits>('/files/limits');
}

export function tooLargeMessage(file: File, limits: FileLimits): string | null {
  return file.size > limits.maxFileBytes
    ? `${file.name} is ${formatBytes(file.size)}. Files are limited to ${formatBytes(limits.maxFileBytes)} each.`
    : null;
}

export async function uploadFile(
  file: File,
  target: { purpose: 'kb' } | { purpose: 'attachment'; channelId: string },
): Promise<UploadedFile> {
  const params = new URLSearchParams({ ...target, name: file.name, mime: file.type });
  const response = await fetch(`/api/files?${params.toString()}`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'content-type': 'application/octet-stream' },
    body: file,
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    throw new ApiError(
      response.status,
      data && typeof data.error === 'string' ? data.error : `Could not upload ${file.name} (${response.status})`,
    );
  }
  return data as UploadedFile;
}

/** Link for a citation: the web page or recording, or the stored source opened at the cited page. */
export function citationHref(citation: Citation): string | null {
  const url = safeUrl(citation.url);
  if (url) return recordingHref(url, citation.start);
  if (!citation.hasFile || !citation.documentId) return null;
  return `/api/documents/${citation.documentId}/file${citation.page ? `#page=${citation.page}` : ''}`;
}
