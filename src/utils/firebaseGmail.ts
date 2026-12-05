import { getApp, getApps, initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';
import { buildMimeEmailWithAttachment, toBase64Url } from './gmailMime';

export { buildMimeEmailWithAttachment, toBase64Url };

export const GMAIL_SEND_SCOPE = 'https://www.googleapis.com/auth/gmail.send';

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(app);

// In-memory OAuth access token only (never persisted to localStorage or sessionStorage)
let cachedGmailAccessToken: string | null = null;
let isSigningIn = false;

export interface GmailSessionUser {
  email: string;
  displayName: string | null;
  accessToken: string;
}

export type GmailAuthObservation =
  | { state: 'connected'; user: GmailSessionUser }
  | { state: 'expired'; email: string; displayName: string | null }
  | { state: 'signed-out' };

export interface ServerGmailStatus {
  ok: boolean;
  mode: 'server-refresh-token' | 'session-bearer';
  persistentConfigured: boolean;
  missingEnvVars: string[];
  senderHint?: string;
}

export class GmailRequestError extends Error {
  code: string;
  httpStatus: number;

  constructor(message: string, code: string, httpStatus = 500) {
    super(message);
    this.name = 'GmailRequestError';
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

export function subscribeGmailAuthChanges(
  onObservation: (observation: GmailAuthObservation) => void
): () => void {
  return onAuthStateChanged(auth, (user: User | null) => {
    if (user && cachedGmailAccessToken && user.email) {
      onObservation({
        state: 'connected',
        user: {
          email: user.email,
          displayName: user.displayName,
          accessToken: cachedGmailAccessToken,
        },
      });
    } else if (!isSigningIn) {
      if (user && user.email) {
        onObservation({
          state: 'expired',
          email: user.email,
          displayName: user.displayName,
        });
      } else {
        cachedGmailAccessToken = null;
        onObservation({ state: 'signed-out' });
      }
    }
  });
}

export async function connectGmailAccount(options?: {
  forceConsent?: boolean;
}): Promise<GmailSessionUser> {
  const provider = new GoogleAuthProvider();
  provider.addScope(GMAIL_SEND_SCOPE);
  provider.setCustomParameters({
    prompt: options?.forceConsent ? 'consent select_account' : 'select_account',
  });

  isSigningIn = true;
  try {
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new GmailRequestError(
        'Google sign-in completed, but no Gmail send access token was returned. Please grant Gmail send permission and retry.',
        'REAUTH_REQUIRED',
        403
      );
    }
    const email = result.user.email;
    if (!email) {
      throw new GmailRequestError(
        'Signed-in Google account did not provide an email address.',
        'REAUTH_REQUIRED',
        400
      );
    }
    cachedGmailAccessToken = credential.accessToken;
    return {
      email,
      displayName: result.user.displayName,
      accessToken: cachedGmailAccessToken,
    };
  } finally {
    isSigningIn = false;
  }
}

export async function disconnectGmailAccount(): Promise<void> {
  cachedGmailAccessToken = null;
  try {
    await signOut(auth);
  } catch {
    // Ignore sign-out errors if session was already cleared
  }
}

export function getInMemoryGmailAccessToken(): string | null {
  return cachedGmailAccessToken;
}

export async function fetchServerGmailStatus(): Promise<ServerGmailStatus> {
  try {
    const response = await fetch('/api/gmail/status');
    const data = (await response.json().catch(() => null)) as ServerGmailStatus | null;
    if (response.ok && data) {
      return data;
    }
  } catch {
    // Fall back safely when server status check fails
  }
  return {
    ok: false,
    mode: 'session-bearer',
    persistentConfigured: false,
    missingEnvVars: ['GMAIL_CLIENT_ID', 'GMAIL_CLIENT_SECRET', 'GMAIL_REFRESH_TOKEN'],
  };
}

export async function sendReportViaGmail(params: {
  accessToken?: string | null;
  to: string;
  from?: string;
  subject: string;
  bodyText: string;
  operationId?: string;
  attachment?: {
    filename: string;
    mimeType: string;
    base64Content: string;
  };
}): Promise<{ id: string; threadId?: string; deduplicated?: boolean }> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (params.accessToken) {
    headers.Authorization = `Bearer ${params.accessToken}`;
  }

  const response = await fetch('/api/gmail/send', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      to: params.to,
      from: params.from,
      subject: params.subject,
      bodyText: params.bodyText,
      operationId: params.operationId,
      attachment: params.attachment,
    }),
  });

  const data = (await response.json().catch(() => ({}))) as {
    ok?: boolean;
    id?: string;
    threadId?: string;
    deduplicated?: boolean;
    code?: string;
    message?: string;
  };

  if (!response.ok || !data.ok || !data.id) {
    const code = data.code || (response.status === 401 ? 'AUTHORIZATION_EXPIRED' : response.status === 403 ? 'REAUTH_REQUIRED' : 'GMAIL_UPSTREAM_ERROR');
    if (response.status === 401 || response.status === 403) {
      cachedGmailAccessToken = null;
    }
    throw new GmailRequestError(
      data.message || `Gmail delivery failed (HTTP ${response.status}).`,
      code,
      response.status
    );
  }

  return {
    id: data.id,
    threadId: data.threadId,
    deduplicated: data.deduplicated,
  };
}
