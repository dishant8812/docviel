import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { GmailDeliveryRecord } from '../types/docveil';
import {
  connectGmailAccount,
  disconnectGmailAccount,
  fetchServerGmailStatus,
  getInMemoryGmailAccessToken,
  sendReportViaGmail,
  subscribeGmailAuthChanges,
} from '../utils/firebaseGmail';
import { isValidEmailAddress } from '../utils/gmailMime';

export type GmailConnectionState =
  | 'Not Connected'
  | 'Connecting'
  | 'Connected'
  | 'Refreshing Authorization'
  | 'Sending Email'
  | 'Email Sent'
  | 'Email Failed'
  | 'Authorization Expired'
  | 'Reauthorization Required';

export interface PendingGmailAttachment {
  filename: string;
  mimeType: string;
  base64Content: string;
  exportType: 'JSON' | 'CSV' | 'PDF';
  privacyLabel: string;
  filterLabel: string;
  recordCount: number;
  operationId: string;
}

interface GmailConnectedUser {
  email: string;
  displayName: string | null;
}

interface GmailContextValue {
  connectionState: GmailConnectionState;
  gmailUser: GmailConnectedUser | null;
  persistentServerMode: boolean;
  recipientEmail: string;
  setRecipientEmail: (email: string) => void;
  autoEmailOnExport: boolean;
  setAutoEmailOnExport: (enabled: boolean) => void;
  authError: string | null;
  deliveryRecord: GmailDeliveryRecord;
  lastFailedAttachment: PendingGmailAttachment | null;
  connectGmail: (options?: { forceConsent?: boolean }) => Promise<boolean>;
  disconnectGmail: () => Promise<void>;
  sendAttachmentEmail: (attachment: PendingGmailAttachment) => Promise<void>;
  sendTestEmail: () => Promise<void>;
  refreshStatus: () => Promise<void>;
}

const GmailContext = createContext<GmailContextValue | null>(null);

export const GmailProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [connectionState, setConnectionState] = useState<GmailConnectionState>('Not Connected');
  const [gmailUser, setGmailUser] = useState<GmailConnectedUser | null>(null);
  const [persistentServerMode, setPersistentServerMode] = useState<boolean>(false);
  const [recipientEmail, setRecipientEmail] = useState<string>('');
  const [autoEmailOnExport, setAutoEmailOnExport] = useState<boolean>(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [deliveryRecord, setDeliveryRecord] = useState<GmailDeliveryRecord>({ status: 'idle' });
  const [lastFailedAttachment, setLastFailedAttachment] =
    useState<PendingGmailAttachment | null>(null);

  const completedOpsRef = useRef<Set<string>>(new Set());
  const inFlightOpsRef = useRef<Set<string>>(new Set());
  const persistentRef = useRef<boolean>(false);

  const refreshStatus = useCallback(async () => {
    const status = await fetchServerGmailStatus();
    persistentRef.current = status.persistentConfigured;
    setPersistentServerMode(status.persistentConfigured);
    if (status.persistentConfigured) {
      setConnectionState((prev) =>
        prev === 'Not Connected' || prev === 'Authorization Expired' ? 'Connected' : prev
      );
      setGmailUser((prev) =>
        prev ?? {
          email: status.senderHint || 'Configured Server Gmail',
          displayName: 'Server OAuth Refresh Token',
        }
      );
    }
  }, []);

  useEffect(() => {
    void refreshStatus();
  }, [refreshStatus]);

  useEffect(() => {
    const unsubscribe = subscribeGmailAuthChanges((obs) => {
      if (obs.state === 'connected') {
        setGmailUser({ email: obs.user.email, displayName: obs.user.displayName });
        setRecipientEmail((prev) => prev || obs.user.email);
        setAuthError(null);
        setConnectionState((prev) =>
          prev === 'Sending Email' ? prev : 'Connected'
        );
      } else if (obs.state === 'expired') {
        setGmailUser({ email: obs.email, displayName: obs.displayName });
        setRecipientEmail((prev) => prev || obs.email);
        if (!persistentRef.current) {
          setConnectionState((prev) =>
            prev === 'Connecting' || prev === 'Refreshing Authorization'
              ? prev
              : 'Authorization Expired'
          );
        }
      } else {
        if (!persistentRef.current) {
          setGmailUser(null);
          setConnectionState((prev) =>
            prev === 'Connecting' ? prev : 'Not Connected'
          );
        }
      }
    });
    return unsubscribe;
  }, []);

  const connectGmail = useCallback(async (options?: { forceConsent?: boolean }): Promise<boolean> => {
    const hadPreviousUser = Boolean(gmailUser);
    setConnectionState(hadPreviousUser ? 'Refreshing Authorization' : 'Connecting');
    setAuthError(null);
    try {
      const user = await connectGmailAccount({ forceConsent: options?.forceConsent });
      setGmailUser({ email: user.email, displayName: user.displayName });
      setRecipientEmail((prev) => prev || user.email);
      setConnectionState('Connected');
      return true;
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Unable to sign in with Google for Gmail delivery.';
      setAuthError(msg);
      setConnectionState(hadPreviousUser ? 'Reauthorization Required' : 'Not Connected');
      return false;
    }
  }, [gmailUser]);

  const disconnectGmail = useCallback(async () => {
    await disconnectGmailAccount();
    setGmailUser(null);
    setAutoEmailOnExport(false);
    setAuthError(null);
    setDeliveryRecord({ status: 'idle' });
    setLastFailedAttachment(null);
    setConnectionState(persistentRef.current ? 'Connected' : 'Not Connected');
  }, []);

  const handleDispatchError = useCallback(
    (err: unknown, exportType: string, targetRecipient: string, attachment?: PendingGmailAttachment) => {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code ?? '')
          : '';
      const msg = err instanceof Error ? err.message : 'Failed to deliver email via Gmail API.';

      if (attachment) {
        setLastFailedAttachment(attachment);
      }

      if (code === 'AUTHORIZATION_EXPIRED') {
        setConnectionState('Authorization Expired');
      } else if (code === 'REAUTH_REQUIRED') {
        setConnectionState('Reauthorization Required');
      } else {
        setConnectionState('Email Failed');
      }

      setDeliveryRecord({
        status: 'error',
        timestamp: new Date().toISOString(),
        recipient: targetRecipient || '(none)',
        exportType,
        errorMessage: msg,
      });
    },
    []
  );

  const sendAttachmentEmail = useCallback(
    async (attachment: PendingGmailAttachment) => {
      const opId = attachment.operationId;
      if (completedOpsRef.current.has(opId) || inFlightOpsRef.current.has(opId)) {
        return;
      }

      const token = getInMemoryGmailAccessToken();
      const targetRecipient = recipientEmail.trim();

      if (!token && !persistentRef.current) {
        setLastFailedAttachment(attachment);
        setConnectionState(gmailUser ? 'Authorization Expired' : 'Not Connected');
        setDeliveryRecord({
          status: 'error',
          timestamp: new Date().toISOString(),
          recipient: targetRecipient || '(none)',
          exportType: attachment.exportType,
          errorMessage: gmailUser
            ? 'Local download completed, but Gmail session authorization expired (for example after page reload). Click Reconnect Gmail once, then click Retry Email Delivery.'
            : 'Local download completed, but Gmail is not connected. Connect Gmail above, then click Retry Email Delivery.',
        });
        return;
      }

      if (!isValidEmailAddress(targetRecipient)) {
        setLastFailedAttachment(attachment);
        setConnectionState('Email Failed');
        setDeliveryRecord({
          status: 'error',
          timestamp: new Date().toISOString(),
          recipient: targetRecipient || '(empty)',
          exportType: attachment.exportType,
          errorMessage:
            'Local download completed, but email delivery failed because the recipient email address is invalid.',
        });
        return;
      }

      inFlightOpsRef.current.add(opId);
      setConnectionState('Sending Email');
      setDeliveryRecord({
        status: 'sending',
        recipient: targetRecipient,
        exportType: attachment.exportType,
      });

      try {
        const subject = `DOCVEIL ${attachment.exportType} Report (${attachment.filterLabel}) — ${new Date().toLocaleDateString()}`;
        const bodyText = [
          'DOCVEIL — Intelligent Digital Privacy Protection System',
          '',
          `Attached is your exported ${attachment.exportType} report (${attachment.filename}).`,
          `Filter Scope: ${attachment.filterLabel}`,
          `Records Included: ${attachment.recordCount}`,
          `Privacy Mode: ${attachment.privacyLabel}`,
          `Export Timestamp: ${new Date().toISOString()}`,
          '',
          'Notice: Automated checks inspect supported patterns and metadata formats only and do not guarantee complete privacy removal or website safety.',
        ].join('\n');

        const sent = await sendReportViaGmail({
          accessToken: token,
          to: targetRecipient,
          from: gmailUser?.email && gmailUser.email.includes('@') ? gmailUser.email : undefined,
          subject,
          bodyText,
          operationId: opId,
          attachment: {
            filename: attachment.filename,
            mimeType: attachment.mimeType,
            base64Content: attachment.base64Content,
          },
        });

        completedOpsRef.current.add(opId);
        setLastFailedAttachment(null);
        setConnectionState('Email Sent');
        setDeliveryRecord({
          status: 'sent',
          timestamp: new Date().toISOString(),
          recipient: targetRecipient,
          exportType: attachment.exportType,
          messageId: sent.id,
        });
      } catch (err) {
        handleDispatchError(err, attachment.exportType, targetRecipient, attachment);
      } finally {
        inFlightOpsRef.current.delete(opId);
      }
    },
    [gmailUser, handleDispatchError, recipientEmail]
  );

  const sendTestEmail = useCallback(async () => {
    const token = getInMemoryGmailAccessToken();
    const targetRecipient = recipientEmail.trim();
    const opId = `test-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

    if (!token && !persistentRef.current) {
      setConnectionState(gmailUser ? 'Authorization Expired' : 'Not Connected');
      setDeliveryRecord({
        status: 'error',
        timestamp: new Date().toISOString(),
        recipient: targetRecipient || '(none)',
        exportType: 'Test Email',
        errorMessage: gmailUser
          ? 'Your Gmail authorization expired after reload. Click Reconnect Gmail once before sending a test email.'
          : 'Connect your Google / Gmail account first before sending a test email.',
      });
      return;
    }

    if (!isValidEmailAddress(targetRecipient)) {
      setConnectionState('Email Failed');
      setDeliveryRecord({
        status: 'error',
        timestamp: new Date().toISOString(),
        recipient: targetRecipient || '(empty)',
        exportType: 'Test Email',
        errorMessage: 'Enter a valid recipient email address before sending a test email.',
      });
      return;
    }

    inFlightOpsRef.current.add(opId);
    setConnectionState('Sending Email');
    setDeliveryRecord({
      status: 'sending',
      recipient: targetRecipient,
      exportType: 'Test Email',
    });

    try {
      const res = await sendReportViaGmail({
        accessToken: token,
        to: targetRecipient,
        from: gmailUser?.email && gmailUser.email.includes('@') ? gmailUser.email : undefined,
        subject: 'DOCVEIL Gmail Delivery Test — Connection Verified',
        bodyText: [
          'This test message confirms that DOCVEIL Report Center can send reports via your connected Gmail account.',
          `Connected Sender: ${gmailUser?.email ?? 'Server OAuth Credential'}`,
          `Recipient: ${targetRecipient}`,
          `Timestamp: ${new Date().toISOString()}`,
        ].join('\n'),
        operationId: opId,
      });

      completedOpsRef.current.add(opId);
      setConnectionState('Email Sent');
      setDeliveryRecord({
        status: 'sent',
        timestamp: new Date().toISOString(),
        recipient: targetRecipient,
        exportType: 'Test Email',
        messageId: res.id,
      });
    } catch (err) {
      handleDispatchError(err, 'Test Email', targetRecipient);
    } finally {
      inFlightOpsRef.current.delete(opId);
    }
  }, [gmailUser, handleDispatchError, recipientEmail]);

  return (
    <GmailContext.Provider
      value={{
        connectionState,
        gmailUser,
        persistentServerMode,
        recipientEmail,
        setRecipientEmail,
        autoEmailOnExport,
        setAutoEmailOnExport,
        authError,
        deliveryRecord,
        lastFailedAttachment,
        connectGmail,
        disconnectGmail,
        sendAttachmentEmail,
        sendTestEmail,
        refreshStatus,
      }}
    >
      {children}
    </GmailContext.Provider>
  );
};

export function useGmail(): GmailContextValue {
  const ctx = useContext(GmailContext);
  if (!ctx) {
    throw new Error('useGmail must be used inside GmailProvider.');
  }
  return ctx;
}
