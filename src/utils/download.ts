import { formatBytes } from './fileValidation';

export type DownloadStatus = 'started' | 'invalid' | 'failed';

export interface DownloadResult {
  ok: boolean;
  status: DownloadStatus;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  objectUrl: string | null;
  textContent?: string;
  isEmbeddedIframe?: boolean;
  message: string;
}

const MAX_RETAINED_DOWNLOAD_URLS = 15;
const RETAINED_URL_TTL_MS = 60_000;
const MAX_COPYABLE_TEXT_CHARS = 1_500_000;
const retainedDownloadUrls: Array<{ url: string; timer: ReturnType<typeof setTimeout> }> = [];

function detectEmbeddedIframe(): boolean {
  try {
    return typeof window !== 'undefined' && window.self !== window.top;
  } catch {
    return true;
  }
}

function trackObjectUrl(url: string): void {
  if (retainedDownloadUrls.length >= MAX_RETAINED_DOWNLOAD_URLS) {
    const oldest = retainedDownloadUrls.shift();
    if (oldest) {
      clearTimeout(oldest.timer);
      try {
        URL.revokeObjectURL(oldest.url);
      } catch {
        // Ignore URL cleanup error
      }
    }
  }
  const timer = setTimeout(() => {
    const idx = retainedDownloadUrls.findIndex((item) => item.url === url);
    if (idx !== -1) {
      retainedDownloadUrls.splice(idx, 1);
    }
    try {
      URL.revokeObjectURL(url);
    } catch {
      // Ignore URL cleanup error
    }
  }, RETAINED_URL_TTL_MS);

  retainedDownloadUrls.push({ url, timer });
}

export function revokeAllDownloadUrls(): void {
  while (retainedDownloadUrls.length > 0) {
    const entry = retainedDownloadUrls.pop();
    if (entry) {
      clearTimeout(entry.timer);
      try {
        URL.revokeObjectURL(entry.url);
      } catch {
        // Ignore URL cleanup error
      }
    }
  }
}

export function sanitizeDownloadFilename(rawName: string, fallbackName = 'docveil-export.bin'): string {
  const cleaned = String(rawName ?? '')
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g, '_')
    .trim();
  return cleaned.length > 0 ? cleaned : fallbackName;
}

export function toValidBlob(
  input: Blob | Uint8Array | ArrayBuffer | string | null | undefined,
  mimeType?: string
): { blob: Blob | null; error?: string } {
  if (input === null || input === undefined) {
    return { blob: null, error: 'Invalid or empty file: no file content was provided.' };
  }

  let blob: Blob;
  try {
    if (input instanceof Blob) {
      blob = mimeType && input.type !== mimeType ? input.slice(0, input.size, mimeType) : input;
    } else if (input instanceof Uint8Array) {
      if (input.byteLength === 0) {
        return { blob: null, error: 'Invalid or empty file: generated binary data is 0 bytes.' };
      }
      blob = new Blob([input.slice()], {
        type: mimeType || 'application/octet-stream',
      });
    } else if (input instanceof ArrayBuffer) {
      if (input.byteLength === 0) {
        return { blob: null, error: 'Invalid or empty file: ArrayBuffer is 0 bytes.' };
      }
      blob = new Blob([input], {
        type: mimeType || 'application/octet-stream',
      });
    } else if (typeof input === 'string') {
      if (input.length === 0) {
        return { blob: null, error: 'Invalid or empty file: text content is empty.' };
      }
      blob = new Blob([input], {
        type: mimeType || 'text/plain;charset=utf-8',
      });
    } else {
      return { blob: null, error: 'Invalid file type: unsupported binary payload.' };
    }
  } catch (err) {
    return {
      blob: null,
      error: err instanceof Error ? err.message : 'Failed to prepare downloadable Blob.',
    };
  }

  if (!(blob instanceof Blob) || !Number.isFinite(blob.size) || blob.size <= 0) {
    return { blob: null, error: 'Invalid or empty file: generated file is 0 bytes.' };
  }

  return { blob };
}

export function downloadFile(
  input: Blob | Uint8Array | ArrayBuffer | string | null | undefined,
  filename: string,
  options?: { mimeType?: string; textContent?: string }
): DownloadResult {
  const safeName = sanitizeDownloadFilename(filename);
  const prepared = toValidBlob(input, options?.mimeType);
  const embedded = detectEmbeddedIframe();

  const rawTextCandidate =
    typeof options?.textContent === 'string'
      ? options.textContent
      : typeof input === 'string'
      ? input
      : undefined;
  const textContent =
    rawTextCandidate && rawTextCandidate.length > 0 && rawTextCandidate.length <= MAX_COPYABLE_TEXT_CHARS
      ? rawTextCandidate
      : undefined;

  if (!prepared.blob) {
    return {
      ok: false,
      status: 'invalid',
      filename: safeName,
      mimeType: options?.mimeType || 'application/octet-stream',
      sizeBytes: 0,
      objectUrl: null,
      isEmbeddedIframe: embedded,
      message: prepared.error || `Invalid or empty file for "${safeName}".`,
    };
  }

  const blob = prepared.blob;
  if (typeof document === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return {
      ok: false,
      status: 'failed',
      filename: safeName,
      mimeType: blob.type || options?.mimeType || 'application/octet-stream',
      sizeBytes: blob.size,
      objectUrl: null,
      textContent,
      isEmbeddedIframe: embedded,
      message: 'Browser download API is unavailable in this environment.',
    };
  }

  let objectUrl: string | null = null;
  try {
    objectUrl = URL.createObjectURL(blob);
    trackObjectUrl(objectUrl);

    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = safeName;
    anchor.style.position = 'fixed';
    anchor.style.left = '-9999px';
    anchor.style.top = '0';
    anchor.style.width = '1px';
    anchor.style.height = '1px';
    anchor.style.opacity = '0.001';
    anchor.style.pointerEvents = 'none';
    document.body.appendChild(anchor);
    anchor.click();

    setTimeout(() => {
      try {
        anchor.remove();
      } catch {
        // Ignore DOM cleanup if already detached
      }
    }, 1500);

    return {
      ok: true,
      status: 'started',
      filename: safeName,
      mimeType: blob.type || options?.mimeType || 'application/octet-stream',
      sizeBytes: blob.size,
      objectUrl,
      textContent,
      isEmbeddedIframe: embedded,
      message: embedded
        ? `Export ready: ${safeName} (${formatBytes(blob.size)})`
        : `Download started: ${safeName} (${formatBytes(blob.size)})`,
    };
  } catch (err) {
    return {
      ok: false,
      status: 'failed',
      filename: safeName,
      mimeType: blob.type || options?.mimeType || 'application/octet-stream',
      sizeBytes: blob.size,
      objectUrl,
      textContent,
      isEmbeddedIframe: embedded,
      message:
        err instanceof Error
          ? `Download failed for ${safeName}: ${err.message}`
          : `Download failed for ${safeName}.`,
    };
  }
}
