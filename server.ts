import 'dotenv/config';
import express from 'express';
import type { Request, Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI } from '@google/genai';
import {
  buildMimeEmailWithAttachment,
  isValidEmailAddress,
  sanitizeHeaderField,
  toBase64Url,
} from './src/utils/gmailMime.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const GEMINI_IMAGE_MODEL = 'gemini-3.1-flash-lite-image';

type AiEditTreatment = 'seamless-conceal' | 'studio-soften' | 'clean-matte';

interface EditImageBody {
  imageBase64?: unknown;
  mimeType?: unknown;
  treatment?: unknown;
  protectedCount?: unknown;
}

interface GmailSendBody {
  to?: unknown;
  from?: unknown;
  subject?: unknown;
  bodyText?: unknown;
  operationId?: unknown;
  attachment?: {
    filename?: unknown;
    mimeType?: unknown;
    base64Content?: unknown;
  };
}

interface ServerRefreshTokenCache {
  accessToken: string;
  expiresAtMs: number;
}

interface GmailOperationRecord {
  status: 'pending' | 'sent';
  messageId?: string;
  threadId?: string;
  createdAtMs: number;
}

let serverRefreshCache: ServerRefreshTokenCache | null = null;
const gmailOperationCache = new Map<string, GmailOperationRecord>();

function pruneOperationCache(now = Date.now()): void {
  const ttlMs = 15 * 60 * 1000;
  for (const [key, entry] of gmailOperationCache.entries()) {
    if (now - entry.createdAtMs > ttlMs) {
      gmailOperationCache.delete(key);
    }
  }
  while (gmailOperationCache.size > 500) {
    const oldestKey = gmailOperationCache.keys().next().value;
    if (!oldestKey) break;
    gmailOperationCache.delete(oldestKey);
  }
}

function getMissingServerGmailEnvVars(): string[] {
  const missing: string[] = [];
  if (!process.env.GMAIL_CLIENT_ID?.trim()) missing.push('GMAIL_CLIENT_ID');
  if (!process.env.GMAIL_CLIENT_SECRET?.trim()) missing.push('GMAIL_CLIENT_SECRET');
  if (!process.env.GMAIL_REFRESH_TOKEN?.trim()) missing.push('GMAIL_REFRESH_TOKEN');
  return missing;
}

async function getServerRefreshAccessToken(): Promise<string> {
  const clientId = process.env.GMAIL_CLIENT_ID?.trim();
  const clientSecret = process.env.GMAIL_CLIENT_SECRET?.trim();
  const refreshToken = process.env.GMAIL_REFRESH_TOKEN?.trim();

  if (!clientId || !clientSecret || !refreshToken) {
    throw new Error('SERVER_REFRESH_NOT_CONFIGURED');
  }

  if (serverRefreshCache && Date.now() < serverRefreshCache.expiresAtMs - 60_000) {
    return serverRefreshCache.accessToken;
  }

  const form = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: refreshToken,
    grant_type: 'refresh_token',
  });

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form.toString(),
  });

  const tokenData = (await tokenRes.json().catch(() => ({}))) as {
    access_token?: string;
    expires_in?: number;
    error?: string;
    error_description?: string;
  };

  if (!tokenRes.ok || !tokenData.access_token) {
    serverRefreshCache = null;
    const detail = tokenData.error_description || tokenData.error || `HTTP ${tokenRes.status}`;
    throw new Error(`REFRESH_TOKEN_FAILED:${detail}`);
  }

  const expiresInSec = typeof tokenData.expires_in === 'number' ? tokenData.expires_in : 3500;
  serverRefreshCache = {
    accessToken: tokenData.access_token,
    expiresAtMs: Date.now() + expiresInSec * 1000,
  };
  return serverRefreshCache.accessToken;
}

function getTreatmentInstruction(treatment: AiEditTreatment): string {
  switch (treatment) {
    case 'studio-soften':
      return 'Gently soften cluttered background surfaces while keeping the redacted regions cleanly covered with solid matte blocks or neutral framing.';
    case 'clean-matte':
      return 'Render the protected areas as crisp neutral archival blocks and gently balance ambient lighting without inventing or restoring any covered content.';
    case 'seamless-conceal':
    default:
      return 'Keep the selected privacy-protected blocks visibly concealed and maintain a clean, coherent, natural presentation of the non-sensitive surroundings.';
  }
}

function classifyGeminiError(err: unknown): { status: number; code: string; message: string } {
  const rawMessage = err instanceof Error ? err.message : String(err ?? 'Unknown error');
  const lower = rawMessage.toLowerCase();

  if (rawMessage === 'GEMINI_API_KEY_MISSING' || lower.includes('api key not valid') || lower.includes('api_key_invalid')) {
    return {
      status: 400,
      code: 'API_KEY_INVALID',
      message:
        'Gemini API key is missing or invalid on the server. Please configure a valid billing-enabled key in Settings > Secrets.',
    };
  }

  if (
    lower.includes('403') ||
    lower.includes('permission_denied') ||
    lower.includes('billing') ||
    lower.includes('paid')
  ) {
    return {
      status: 403,
      code: 'BILLING_OR_PERMISSION_REQUIRED',
      message:
        'Gemini image editing requires a billing-enabled (paid) API key with permission for image models. Check Settings > Secrets.',
    };
  }

  if (lower.includes('429') || lower.includes('resource_exhausted') || lower.includes('quota') || lower.includes('rate limit')) {
    return {
      status: 429,
      code: 'QUOTA_EXCEEDED',
      message:
        'Gemini API quota or rate limit was exceeded. Upgrade to a paid tier or wait briefly before retrying.',
    };
  }

  if (lower.includes('404') || lower.includes('not_found') || lower.includes('not found')) {
    return {
      status: 404,
      code: 'MODEL_UNAVAILABLE',
      message: `Requested Gemini image model (${GEMINI_IMAGE_MODEL}) is currently unavailable or unsupported for this project.`,
    };
  }

  if (lower.includes('fetch') || lower.includes('network') || lower.includes('timeout') || lower.includes('econn')) {
    return {
      status: 503,
      code: 'NETWORK_ERROR',
      message: 'Network connection to the Gemini image service failed or timed out. Please retry.',
    };
  }

  return {
    status: 502,
    code: 'GEMINI_UPSTREAM_ERROR',
    message: `Gemini image generation failed: ${rawMessage}`,
  };
}

async function startServer() {
  const app = express();
  const port = Number(process.env.PORT || 3000);
  const isProduction = process.env.NODE_ENV === 'production';

  app.use(express.json({ limit: '25mb' }));

  app.get('/api/health/gemini', (_req: Request, res: Response) => {
    const configured = Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim().length > 0);
    res.json({
      ok: true,
      configured,
      model: GEMINI_IMAGE_MODEL,
    });
  });

  app.get('/api/gmail/status', (_req: Request, res: Response) => {
    const missingEnvVars = getMissingServerGmailEnvVars();
    const persistentConfigured = missingEnvVars.length === 0;
    res.json({
      ok: true,
      mode: persistentConfigured ? 'server-refresh-token' : 'session-bearer',
      persistentConfigured,
      missingEnvVars,
    });
  });

  app.post('/api/gmail/send', async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as GmailSendBody;

    if (typeof body.to !== 'string' || !isValidEmailAddress(body.to)) {
      res.status(400).json({
        ok: false,
        code: 'INVALID_RECIPIENT',
        message: 'A valid recipient email address is required.',
      });
      return;
    }

    if (body.from !== undefined && (typeof body.from !== 'string' || (body.from.trim().length > 0 && !isValidEmailAddress(body.from)))) {
      res.status(400).json({
        ok: false,
        code: 'INVALID_SENDER',
        message: 'Sender email address format is invalid.',
      });
      return;
    }

    if (typeof body.subject !== 'string' || sanitizeHeaderField(body.subject).length === 0 || body.subject.length > 500) {
      res.status(400).json({
        ok: false,
        code: 'INVALID_SUBJECT',
        message: 'Email subject must be a non-empty string under 500 characters.',
      });
      return;
    }

    if (typeof body.bodyText !== 'string' || body.bodyText.length > 100_000) {
      res.status(400).json({
        ok: false,
        code: 'INVALID_BODY',
        message: 'Email body text must be a valid string.',
      });
      return;
    }

    let validatedAttachment:
      | { filename: string; mimeType: string; base64Content: string }
      | undefined;

    if (body.attachment !== undefined) {
      const att = body.attachment;
      if (
        !att ||
        typeof att.filename !== 'string' ||
        typeof att.mimeType !== 'string' ||
        typeof att.base64Content !== 'string' ||
        att.filename.trim().length === 0 ||
        att.base64Content.trim().length === 0
      ) {
        res.status(400).json({
          ok: false,
          code: 'INVALID_ATTACHMENT',
          message: 'Attachment must include a non-empty filename, MIME type, and base64 content.',
        });
        return;
      }

      const cleanB64 = att.base64Content.replace(/\s+/g, '');
      if (!/^[A-Za-z0-9+/=]+$/.test(cleanB64)) {
        res.status(400).json({
          ok: false,
          code: 'INVALID_ATTACHMENT_BASE64',
          message: 'Attachment content must be valid base64 data.',
        });
        return;
      }

      const approxBytes = Math.floor((cleanB64.length * 3) / 4);
      if (approxBytes > 15 * 1024 * 1024) {
        res.status(413).json({
          ok: false,
          code: 'ATTACHMENT_TOO_LARGE',
          message: 'Attachment exceeds the 15 MB Gmail delivery limit.',
        });
        return;
      }

      validatedAttachment = {
        filename: sanitizeHeaderField(att.filename),
        mimeType: sanitizeHeaderField(att.mimeType),
        base64Content: cleanB64,
      };
    }

    const opId =
      typeof body.operationId === 'string' && body.operationId.trim().length > 0
        ? body.operationId.trim().slice(0, 128)
        : null;

    pruneOperationCache();
    if (opId) {
      const existing = gmailOperationCache.get(opId);
      if (existing?.status === 'sent' && existing.messageId) {
        res.json({
          ok: true,
          id: existing.messageId,
          threadId: existing.threadId,
          deduplicated: true,
        });
        return;
      }
      if (existing?.status === 'pending') {
        res.status(409).json({
          ok: false,
          code: 'DUPLICATE_IN_FLIGHT',
          message: 'Email delivery for this export is already in progress.',
        });
        return;
      }
      gmailOperationCache.set(opId, { status: 'pending', createdAtMs: Date.now() });
    }

    const clearPending = () => {
      if (opId) {
        const cur = gmailOperationCache.get(opId);
        if (cur?.status === 'pending') {
          gmailOperationCache.delete(opId);
        }
      }
    };

    try {
      const authHeader = req.headers.authorization;
      const bearerToken =
        typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')
          ? authHeader.slice(7).trim()
          : '';

      const persistentConfigured = getMissingServerGmailEnvVars().length === 0;
      let accessToken = bearerToken;

      if (!accessToken && persistentConfigured) {
        try {
          accessToken = await getServerRefreshAccessToken();
        } catch (refreshErr) {
          clearPending();
          const detail = refreshErr instanceof Error ? refreshErr.message : 'Refresh failed';
          res.status(401).json({
            ok: false,
            code: 'REAUTH_REQUIRED',
            message: `Configured server Gmail refresh token failed (${detail}). Update credentials or sign in via Google.`,
          });
          return;
        }
      }

      if (!accessToken) {
        clearPending();
        res.status(401).json({
          ok: false,
          code: 'REAUTH_REQUIRED',
          message: 'Gmail is not authorized for this request. Connect or reconnect Gmail and retry.',
        });
        return;
      }

      const rawMime = buildMimeEmailWithAttachment({
        to: body.to,
        from: typeof body.from === 'string' && body.from.trim() ? body.from : undefined,
        subject: body.subject,
        bodyText: body.bodyText,
        attachment: validatedAttachment,
      });

      const encodedRaw = toBase64Url(rawMime);

      let gmailRes = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ raw: encodedRaw }),
      });

      // If Bearer token expired and server refresh credentials exist, refresh once cleanly
      if (gmailRes.status === 401 && bearerToken && persistentConfigured) {
        serverRefreshCache = null;
        const freshToken = await getServerRefreshAccessToken();
        gmailRes = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${freshToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ raw: encodedRaw }),
        });
      }

      const gmailData = (await gmailRes.json().catch(() => ({}))) as {
        id?: string;
        threadId?: string;
        error?: { code?: number; message?: string; status?: string };
      };

      if (!gmailRes.ok || !gmailData.id) {
        clearPending();
        if (gmailRes.status === 401) {
          res.status(401).json({
            ok: false,
            code: 'AUTHORIZATION_EXPIRED',
            message:
              gmailData.error?.message ||
              'Gmail session authorization expired. Click Reconnect Gmail once and retry.',
          });
          return;
        }
        if (gmailRes.status === 403) {
          res.status(403).json({
            ok: false,
            code: 'REAUTH_REQUIRED',
            message:
              gmailData.error?.message ||
              'Gmail API permission denied. Reconnect Gmail and grant the https://www.googleapis.com/auth/gmail.send permission.',
          });
          return;
        }
        res.status(gmailRes.status >= 400 ? gmailRes.status : 502).json({
          ok: false,
          code: 'GMAIL_UPSTREAM_ERROR',
          message:
            gmailData.error?.message || `Gmail API rejected the request (HTTP ${gmailRes.status}).`,
        });
        return;
      }

      if (opId) {
        gmailOperationCache.set(opId, {
          status: 'sent',
          messageId: gmailData.id,
          threadId: gmailData.threadId,
          createdAtMs: Date.now(),
        });
      }

      res.json({
        ok: true,
        id: gmailData.id,
        threadId: gmailData.threadId,
      });
    } catch (err) {
      clearPending();
      res.status(502).json({
        ok: false,
        code: 'GMAIL_NETWORK_ERROR',
        message:
          err instanceof Error
            ? `Failed to reach Gmail API: ${err.message}`
            : 'Network error while contacting Gmail API.',
      });
    }
  });

  app.post('/api/gemini/edit-image', async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as EditImageBody;

    if (typeof body.imageBase64 !== 'string' || body.imageBase64.trim().length === 0) {
      res.status(400).json({
        ok: false,
        code: 'INVALID_IMAGE_PAYLOAD',
        message: 'A pre-redacted PNG or JPEG image payload is required.',
      });
      return;
    }

    const mimeType = body.mimeType === 'image/jpeg' ? 'image/jpeg' : 'image/png';
    const cleanBase64 = body.imageBase64.replace(/^data:image\/[a-zA-Z+]+;base64,/, '').trim();

    if (!/^[A-Za-z0-9+/=]+$/.test(cleanBase64)) {
      res.status(400).json({
        ok: false,
        code: 'INVALID_BASE64',
        message: 'Image payload must be valid base64 image data.',
      });
      return;
    }

    const approxBytes = Math.floor((cleanBase64.length * 3) / 4);
    if (approxBytes > 16 * 1024 * 1024) {
      res.status(413).json({
        ok: false,
        code: 'PAYLOAD_TOO_LARGE',
        message: 'Image exceeds the 16 MB upload limit for AI visual editing.',
      });
      return;
    }

    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      res.status(503).json({
        ok: false,
        code: 'API_KEY_MISSING',
        message:
          'No GEMINI_API_KEY is configured on the server. AI Image Editing is unavailable until a paid Gemini API key is selected in Settings > Secrets. Your local Canvas-protected image remains ready to download.',
      });
      return;
    }

    const treatment: AiEditTreatment =
      body.treatment === 'studio-soften' || body.treatment === 'clean-matte'
        ? body.treatment
        : 'seamless-conceal';
    const protectedCount =
      typeof body.protectedCount === 'number' && Number.isFinite(body.protectedCount)
        ? Math.max(0, Math.round(body.protectedCount))
        : 0;

    const promptText = [
      'Create a visually similar edited version of the supplied image.',
      'Preserve the overall composition, background, and unaffected visual details as closely as possible.',
      'Keep all selected privacy-protected regions concealed.',
      'Do not reconstruct, reveal, invent, or reproduce the information that was protected.',
      'Apply the requested visual treatment while keeping the result coherent and natural.',
      protectedCount > 0
        ? `Note: ${protectedCount} sensitive region(s) have already been locally masked or redacted in the supplied derivative.`
        : '',
      getTreatmentInstruction(treatment),
    ]
      .filter(Boolean)
      .join(' ');

    try {
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      const response = await ai.models.generateContent({
        model: GEMINI_IMAGE_MODEL,
        contents: {
          parts: [
            {
              inlineData: {
                data: cleanBase64,
                mimeType,
              },
            },
            {
              text: promptText,
            },
          ],
        },
      });

      let outputBase64: string | null = null;
      let outputMimeType = 'image/png';
      let responseText: string | null = null;

      for (const part of response.candidates?.[0]?.content?.parts ?? []) {
        if (part.inlineData?.data && !outputBase64) {
          outputBase64 = part.inlineData.data;
          outputMimeType = part.inlineData.mimeType || 'image/png';
        } else if (part.text) {
          responseText = part.text;
        }
      }

      if (!outputBase64) {
        res.status(502).json({
          ok: false,
          code: 'NO_IMAGE_OUTPUT',
          message:
            responseText ||
            'Gemini returned text without an edited image. Please retry or use your locally protected image directly.',
        });
        return;
      }

      res.json({
        ok: true,
        model: GEMINI_IMAGE_MODEL,
        imageBase64: outputBase64,
        mimeType: outputMimeType,
        textNote: responseText,
      });
    } catch (err) {
      const classified = classifyGeminiError(err);
      res.status(classified.status).json({
        ok: false,
        code: classified.code,
        message: classified.message,
      });
    }
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR !== 'true',
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      const indexPath = path.join(distDir, 'index.html');
      if (fs.existsSync(indexPath)) {
        res.sendFile(indexPath);
      } else {
        res.status(404).send('Production build not found. Run npm run build first.');
      }
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`DOCVEIL server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start DOCVEIL server:', err);
  process.exit(1);
});
