export interface MimeEmailAttachment {
  filename: string;
  mimeType: string;
  base64Content: string;
}

export interface MimeEmailInput {
  to: string;
  from?: string;
  subject: string;
  bodyText: string;
  attachment?: MimeEmailAttachment;
}

export function isValidEmailAddress(email: string): boolean {
  const trimmed = String(email ?? '').trim();
  if (trimmed.length === 0 || trimmed.length > 254 || /[\r\n]/.test(trimmed)) {
    return false;
  }
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmed);
}

export function sanitizeHeaderField(value: string): string {
  return String(value ?? '').replace(/[\r\n]+/g, ' ').trim();
}

export function toBase64Url(str: string): string {
  const utf8Bytes = new TextEncoder().encode(str);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < utf8Bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...utf8Bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function wrapBase64Lines(b64: string, lineLength = 76): string {
  const cleaned = b64.replace(/\s+/g, '');
  const lines: string[] = [];
  for (let i = 0; i < cleaned.length; i += lineLength) {
    lines.push(cleaned.slice(i, i + lineLength));
  }
  return lines.join('\r\n');
}

export function buildMimeEmailWithAttachment(params: MimeEmailInput): string {
  const cleanTo = sanitizeHeaderField(params.to);
  const cleanSubject = sanitizeHeaderField(params.subject);
  const cleanFrom = params.from ? sanitizeHeaderField(params.from) : undefined;
  const cleanBody = String(params.bodyText ?? '').replace(/\r?\n/g, '\r\n');

  if (!params.attachment) {
    const headers = [
      cleanFrom ? `From: ${cleanFrom}` : null,
      `To: ${cleanTo}`,
      `Subject: ${cleanSubject}`,
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset="UTF-8"',
    ].filter((line): line is string => line !== null);
    return `${headers.join('\r\n')}\r\n\r\n${cleanBody}`;
  }

  const boundary = `docveil_boundary_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const safeFilename = sanitizeHeaderField(params.attachment.filename).replace(/["\\]/g, '_');
  const safeMimeType = sanitizeHeaderField(params.attachment.mimeType) || 'application/octet-stream';

  const lines = [
    cleanFrom ? `From: ${cleanFrom}` : null,
    `To: ${cleanTo}`,
    `Subject: ${cleanSubject}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: 7bit',
    '',
    cleanBody,
    '',
    `--${boundary}`,
    `Content-Type: ${safeMimeType}; name="${safeFilename}"`,
    `Content-Disposition: attachment; filename="${safeFilename}"`,
    'Content-Transfer-Encoding: base64',
    '',
    wrapBase64Lines(params.attachment.base64Content),
    `--${boundary}--`,
  ].filter((line): line is string => line !== null);

  return lines.join('\r\n');
}
