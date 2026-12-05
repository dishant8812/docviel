import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileJson,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  Lock,
  LogOut,
  Mail,
  Printer,
  QrCode,
  RefreshCw,
  Send,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { useSession } from '../../context/SessionContext';
import {
  useGmail,
  type GmailConnectionState,
  type PendingGmailAttachment,
} from '../../context/GmailContext';
import { StatusBadge } from '../../components/common/StatusBadge';
import { ConfirmDialog } from '../../components/common/ConfirmDialog';
import { DownloadStatusBanner } from '../../components/common/DownloadStatusBanner';
import type {
  ReportEntry,
  VerificationBadgeStatus,
} from '../../types/docveil';
import {
  blobToBase64,
  buildReportCsv,
  buildReportJson,
  buildReportPdfBlob,
  formatReportFilename,
} from '../../utils/reportExporter';
import { downloadFile, type DownloadResult } from '../../utils/download';

type ModuleFilter = 'all' | 'document-shield' | 'metadata-shield' | 'qr-inspector';

const FILTER_LABELS: Record<ModuleFilter, string> = {
  all: 'All Modules',
  'document-shield': 'Document Shield',
  'metadata-shield': 'Metadata Shield',
  'qr-inspector': 'QR Inspector',
};

function renderStatusBadge(status: VerificationBadgeStatus, index: number) {
  switch (status) {
    case 'detected':
      return <StatusBadge key={`${status}-${index}`} tone="info" label="Detected" icon="info" />;
    case 'user-confirmed':
      return (
        <StatusBadge
          key={`${status}-${index}`}
          tone="info"
          label="User Confirmed"
          icon="check"
        />
      );
    case 'protected':
      return (
        <StatusBadge key={`${status}-${index}`} tone="success" label="Protected" icon="shield" />
      );
    case 'verified-after-export':
      return (
        <StatusBadge
          key={`${status}-${index}`}
          tone="success"
          label="Verified After Export"
          icon="check"
        />
      );
    default:
      return (
        <StatusBadge
          key={`${status}-${index}`}
          tone="neutral"
          label="Not Verified / Unavailable"
          icon="unavailable"
        />
      );
  }
}

function getGmailStatusBadgeProps(state: GmailConnectionState): {
  tone: 'success' | 'warning' | 'caution' | 'info' | 'neutral';
  icon: 'check' | 'warning' | 'caution' | 'info' | 'unavailable';
} {
  switch (state) {
    case 'Connected':
    case 'Email Sent':
      return { tone: 'success', icon: 'check' };
    case 'Connecting':
    case 'Refreshing Authorization':
    case 'Sending Email':
      return { tone: 'info', icon: 'info' };
    case 'Authorization Expired':
    case 'Reauthorization Required':
      return { tone: 'warning', icon: 'warning' };
    case 'Email Failed':
      return { tone: 'caution', icon: 'caution' };
    case 'Not Connected':
    default:
      return { tone: 'neutral', icon: 'unavailable' };
  }
}

export const ReportCenter: React.FC = () => {
  const { reportEntries, setActiveModule, clearSessionData } = useSession();
  const {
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
  } = useGmail();

  const [moduleFilter, setModuleFilter] = useState<ModuleFilter>('all');
  const [includeUnmaskedExport, setIncludeUnmaskedExport] = useState<boolean>(false);
  const [unmaskedConfirmOpen, setUnmaskedConfirmOpen] = useState<boolean>(false);
  const [clearDialogOpen, setClearDialogOpen] = useState<boolean>(false);

  const [lastDownload, setLastDownload] = useState<DownloadResult | null>(null);
  const [lastExportedAttachment, setLastExportedAttachment] =
    useState<PendingGmailAttachment | null>(null);
  const [exportNotice, setExportNotice] = useState<{
    tone: 'success' | 'error';
    message: string;
  } | null>(null);

  const [testEmailConfirmOpen, setTestEmailConfirmOpen] = useState(false);

  const filteredEntries = useMemo(() => {
    if (moduleFilter === 'all') return reportEntries;
    return reportEntries.filter((e) => e.module === moduleFilter);
  }, [reportEntries, moduleFilter]);

  const kpis = useMemo(() => {
    const totalScans = reportEntries.length;
    let totalDetected = 0;
    let totalProtected = 0;
    let verifiedExports = 0;
    let unresolvedCount = 0;

    for (const entry of reportEntries) {
      totalDetected += entry.counts.detected;
      totalProtected += entry.counts.protected;
      if (entry.statuses.includes('verified-after-export')) {
        verifiedExports += 1;
      }
      if (entry.unresolvedLimitations.length > 0) {
        unresolvedCount += 1;
      }
    }

    return {
      totalScans,
      totalDetected,
      totalProtected,
      verifiedExports,
      unresolvedCount,
    };
  }, [reportEntries]);

  const handleToggleUnmaskedCheckbox = (checked: boolean) => {
    if (!checked) {
      setIncludeUnmaskedExport(false);
      return;
    }
    setUnmaskedConfirmOpen(true);
  };

  const handleToggleAutoEmail = (checked: boolean) => {
    setAutoEmailOnExport(checked);
  };

  const runExport = async (format: 'json' | 'csv' | 'pdf') => {
    if (filteredEntries.length === 0) return;
    setExportNotice(null);

    const filterLabel = FILTER_LABELS[moduleFilter];
    const privacyLabel = includeUnmaskedExport
      ? 'UNMASKED OPT-IN (Raw Values Included)'
      : 'MASKED BY DEFAULT (Privacy-Safe)';

    try {
      let blob: Blob;
      let filename: string;
      let mimeType: string;
      let exportType: 'JSON' | 'CSV' | 'PDF';
      let textContent: string | undefined;

      if (format === 'json') {
        const json = buildReportJson(filteredEntries, includeUnmaskedExport);
        mimeType = 'application/json';
        filename = formatReportFilename('json');
        blob = new Blob([json], { type: mimeType });
        exportType = 'JSON';
        textContent = json;
      } else if (format === 'csv') {
        const csv = buildReportCsv(filteredEntries, includeUnmaskedExport);
        mimeType = 'text/csv;charset=utf-8;';
        filename = formatReportFilename('csv');
        blob = new Blob([csv], { type: mimeType });
        exportType = 'CSV';
        textContent = csv;
      } else {
        mimeType = 'application/pdf';
        filename = formatReportFilename('pdf');
        blob = buildReportPdfBlob(filteredEntries, includeUnmaskedExport, filterLabel);
        exportType = 'PDF';
      }

      // Always execute local download unconditionally first via centralized downloadFile()
      const dlRes = downloadFile(blob, filename, { mimeType, textContent });
      setLastDownload(dlRes);

      if (!dlRes.ok) {
        setExportNotice({
          tone: 'error',
          message: dlRes.message,
        });
        return;
      }

      setExportNotice({
        tone: 'success',
        message: `Exported ${filename} (${filteredEntries.length} record${
          filteredEntries.length === 1 ? '' : 's'
        }, ${includeUnmaskedExport ? 'unmasked opt-in' : 'masked'}).`,
      });

      const base64Content = await blobToBase64(blob);
      const operationId =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `export-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

      const attachment: PendingGmailAttachment = {
        filename,
        mimeType: format === 'csv' ? 'text/csv' : mimeType,
        base64Content,
        exportType,
        privacyLabel,
        filterLabel,
        recordCount: filteredEntries.length,
        operationId,
      };
      setLastExportedAttachment(attachment);

      // If auto-email is enabled, send one idempotent email attaching the exact exported file
      if (autoEmailOnExport) {
        await sendAttachmentEmail(attachment);
      }
    } catch (err) {
      setExportNotice({
        tone: 'error',
        message:
          err instanceof Error ? `File generation failed: ${err.message}` : 'Failed to generate report export.',
      });
    }
  };

  const gmailBadge = getGmailStatusBadgeProps(connectionState);
  const canSendNow =
    connectionState === 'Connected' ||
    connectionState === 'Email Sent' ||
    connectionState === 'Email Failed';
  const needsReconnect =
    connectionState === 'Authorization Expired' ||
    connectionState === 'Reauthorization Required';
  const isBusyAuth =
    connectionState === 'Connecting' || connectionState === 'Refreshing Authorization';

  const renderModuleIcon = (mod: ReportEntry['module']) => {
    switch (mod) {
      case 'document-shield':
        return <FileText className="w-4 h-4 text-[#0284C7]" aria-hidden="true" />;
      case 'metadata-shield':
        return <ImageIcon className="w-4 h-4 text-[#0F766E]" aria-hidden="true" />;
      case 'qr-inspector':
        return <QrCode className="w-4 h-4 text-[#B45309]" aria-hidden="true" />;
    }
  };

  return (
    <div className="space-y-6">
      {/* Print-Only Formal Header */}
      <div className="hidden print-only border-b border-slate-300 pb-4 mb-4">
        <h1 className="text-2xl font-bold text-[#0F172A]">
          DOCVEIL — Session Privacy &amp; Verification Report
        </h1>
        <p className="text-xs text-[#475569] mt-1">
          Printed: {new Date().toLocaleString()} · Privacy mode:{' '}
          {includeUnmaskedExport ? 'Unmasked values included' : 'Sensitive values masked'}
        </p>
      </div>

      {/* Header & KPIs */}
      <div className="no-print rounded-2xl border border-[#DCE8F5] bg-white p-5 sm:p-6 shadow-xs space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="font-display text-2xl font-bold text-[#0F172A]">
                DOCVEIL Report Center
              </h1>
              <StatusBadge tone="success" label="Masked by Default" icon="shield" />
            </div>
            <p className="text-sm text-[#334155]">
              Combined session log of detected exposures, user-confirmed protections, verification
              outcomes, downloadable exports, and optional Gmail delivery.
            </p>
          </div>

          {reportEntries.length > 0 && (
            <button
              type="button"
              onClick={() => setClearDialogOpen(true)}
              className="min-h-[44px] inline-flex items-center gap-2 rounded-xl border border-[#FECACA] bg-[#FFF1F0] px-4 py-2 text-sm font-semibold text-[#DC2626] hover:bg-[#FEE2E2] transition-colors whitespace-nowrap shrink-0"
            >
              <Trash2 className="w-4 h-4" aria-hidden="true" />
              <span>Clear Session Data</span>
            </button>
          )}
        </div>

        {/* KPI Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          <div className="rounded-xl border border-[#DCE8F5] bg-[#F8FBFF] p-3.5">
            <span className="text-xs font-medium text-[#64748B]">Total Scans</span>
            <p className="mt-1 font-mono-tabular text-2xl font-bold text-[#0F172A]">
              {kpis.totalScans}
            </p>
          </div>
          <div className="rounded-xl border border-[#DCE8F5] bg-[#F8FBFF] p-3.5">
            <span className="text-xs font-medium text-[#64748B]">Findings / Signals</span>
            <p className="mt-1 font-mono-tabular text-2xl font-bold text-[#0284C7]">
              {kpis.totalDetected}
            </p>
          </div>
          <div className="rounded-xl border border-[#DCE8F5] bg-[#F8FBFF] p-3.5">
            <span className="text-xs font-medium text-[#64748B]">Items Protected</span>
            <p className="mt-1 font-mono-tabular text-2xl font-bold text-[#0F766E]">
              {kpis.totalProtected}
            </p>
          </div>
          <div className="rounded-xl border border-[#DCE8F5] bg-[#F8FBFF] p-3.5">
            <span className="text-xs font-medium text-[#64748B]">Verified Exports</span>
            <p className="mt-1 font-mono-tabular text-2xl font-bold text-[#0D9488]">
              {kpis.verifiedExports}
            </p>
          </div>
          <div className="col-span-2 sm:col-span-1 rounded-xl border border-[#DCE8F5] bg-[#F8FBFF] p-3.5">
            <span className="text-xs font-medium text-[#64748B]">With Limitations</span>
            <p className="mt-1 font-mono-tabular text-2xl font-bold text-[#B45309]">
              {kpis.unresolvedCount}
            </p>
          </div>
        </div>
      </div>

      {/* Session Storage Notice */}
      <div className="rounded-2xl border border-[#A7F3D0] bg-[#EAF8F0] px-5 py-3.5 text-xs sm:text-sm text-[#0F766E] flex items-start gap-3">
        <Lock className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
        <div>
          <strong>Session Storage Notice:</strong> Original uploaded files and inspection records
          stay strictly in browser memory (never written to{' '}
          <code className="font-mono-tabular">localStorage</code>). Gmail access tokens also remain
          in memory only for the active browser session.
        </div>
      </div>

      {/* Empty State vs Populated Controls */}
      {reportEntries.length === 0 ? (
        <section className="rounded-2xl border border-[#DCE8F5] bg-white p-8 sm:p-12 text-center space-y-5 shadow-xs">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#EAF4FF] border border-[#BAE6FD] text-[#0284C7]">
            <ShieldCheck className="w-7 h-7" aria-hidden="true" />
          </div>
          <div className="space-y-1.5">
            <h2 className="font-display text-xl font-bold text-[#0F172A]">
              No Inspection Records Logged Yet
            </h2>
            <p className="mx-auto max-w-lg text-sm text-[#475569]">
              Run a scan in Document Shield, Metadata Shield, or QR Intelligence Inspector and
              click <strong>Add to Report Center</strong> to compile a unified session report.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => setActiveModule('document-shield')}
              className="min-h-[44px] inline-flex items-center gap-2 rounded-xl bg-[#0EA5E9] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#0284C7]"
            >
              <FileText className="w-4 h-4" aria-hidden="true" />
              <span>Open Document Shield</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveModule('metadata-shield')}
              className="min-h-[44px] inline-flex items-center gap-2 rounded-xl border border-[#DCE8F5] bg-white px-4 py-2.5 text-sm font-semibold text-[#0F172A] hover:bg-[#EAF4FF]"
            >
              <ImageIcon className="w-4 h-4 text-[#0F766E]" aria-hidden="true" />
              <span>Open Metadata Shield</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveModule('qr-inspector')}
              className="min-h-[44px] inline-flex items-center gap-2 rounded-xl border border-[#DCE8F5] bg-white px-4 py-2.5 text-sm font-semibold text-[#0F172A] hover:bg-[#EAF4FF]"
            >
              <QrCode className="w-4 h-4 text-[#B45309]" aria-hidden="true" />
              <span>Open QR Inspector</span>
            </button>
          </div>
        </section>
      ) : (
        <>
          {/* Filter, Export Controls & Opt-in Masking */}
          <section className="no-print rounded-2xl border border-[#DCE8F5] bg-white p-5 space-y-4 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-4">
              {/* Module Filter Tabs */}
              <div
                className="flex flex-wrap items-center gap-1.5 rounded-xl bg-[#F2F8FF] p-1 border border-[#DCE8F5]"
                role="group"
                aria-label="Filter report entries by module"
              >
                {(
                  [
                    ['all', 'All Modules'],
                    ['document-shield', 'Document Shield'],
                    ['metadata-shield', 'Metadata Shield'],
                    ['qr-inspector', 'QR Inspector'],
                  ] as Array<[ModuleFilter, string]>
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setModuleFilter(key)}
                    className={`rounded-lg px-3 py-1.5 text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap ${
                      moduleFilter === key
                        ? 'bg-white text-[#0284C7] shadow-xs'
                        : 'text-[#475569] hover:text-[#0F172A]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {/* Export Buttons */}
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => void runExport('json')}
                  disabled={filteredEntries.length === 0}
                  className="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl bg-[#0EA5E9] px-4 py-2 text-xs sm:text-sm font-semibold text-white hover:bg-[#0284C7] disabled:bg-[#CBD5E1]"
                >
                  <FileJson className="w-4 h-4" aria-hidden="true" />
                  <span>Export JSON</span>
                </button>
                <button
                  type="button"
                  onClick={() => void runExport('csv')}
                  disabled={filteredEntries.length === 0}
                  className="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl bg-[#0D9488] px-4 py-2 text-xs sm:text-sm font-semibold text-white hover:bg-[#0F766E] disabled:bg-[#CBD5E1]"
                >
                  <FileSpreadsheet className="w-4 h-4" aria-hidden="true" />
                  <span>Export CSV</span>
                </button>
                <button
                  type="button"
                  onClick={() => void runExport('pdf')}
                  disabled={filteredEntries.length === 0}
                  className="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl border border-[#0284C7] bg-[#EAF4FF] px-4 py-2 text-xs sm:text-sm font-semibold text-[#0284C7] hover:bg-[#DBEAFE] disabled:opacity-50"
                >
                  <Download className="w-4 h-4" aria-hidden="true" />
                  <span>Save as PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  disabled={filteredEntries.length === 0}
                  className="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl border border-[#DCE8F5] bg-white px-3.5 py-2 text-xs sm:text-sm font-semibold text-[#334155] hover:bg-[#F2F8FF] disabled:opacity-50"
                >
                  <Printer className="w-4 h-4" aria-hidden="true" />
                  <span>Print</span>
                </button>
              </div>
            </div>

            {/* Export Notification & Reliable Fallbacks */}
            <DownloadStatusBanner result={lastDownload} />
            {exportNotice && exportNotice.tone === 'error' && (
              <div
                role="alert"
                className="rounded-xl border border-[#FECACA] bg-[#FFF1F0] px-4 py-2.5 text-xs sm:text-sm flex items-center gap-2 text-[#DC2626]"
              >
                <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{exportNotice.message}</span>
              </div>
            )}

            {/* Inline Email-on-Export Controls & Delivery Status */}
            <div className="border-t border-[#EAF4FF] pt-3 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <label className="inline-flex items-start gap-2.5 cursor-pointer text-xs sm:text-sm text-[#0F172A]">
                  <input
                    type="checkbox"
                    checked={autoEmailOnExport}
                    onChange={(e) => handleToggleAutoEmail(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-[#CBD5E1] text-[#0EA5E9]"
                  />
                  <span>
                    <strong>Email exported report to me on export</strong>{' '}
                    <span className="text-[#475569]">
                      — automatically sends the exported JSON, CSV, or PDF file via Gmail whenever
                      you export.
                    </span>
                  </span>
                </label>

                <StatusBadge
                  tone={gmailBadge.tone}
                  label={
                    gmailUser && canSendNow
                      ? `Gmail: ${gmailUser.email}`
                      : gmailUser && needsReconnect
                      ? `${connectionState}`
                      : connectionState
                  }
                  icon={gmailBadge.icon}
                />
              </div>

              {(autoEmailOnExport || lastExportedAttachment) && (
                <div className="rounded-xl border border-[#DCE8F5] bg-[#F8FBFF] p-3 flex flex-wrap items-center gap-2.5">
                  <div className="flex-1 min-w-[220px]">
                    <label htmlFor="export-recipient-email-input" className="sr-only">
                      Recipient Email Address
                    </label>
                    <input
                      id="export-recipient-email-input"
                      type="email"
                      value={recipientEmail}
                      onChange={(e) => setRecipientEmail(e.target.value)}
                      placeholder="Enter recipient email (e.g. dishant8812@gmail.com)"
                      className="w-full min-h-[38px] rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs sm:text-sm text-[#0F172A] focus:border-[#0EA5E9] focus:outline-none"
                    />
                  </div>

                  {!canSendNow && !persistentServerMode && (
                    <button
                      type="button"
                      disabled={isBusyAuth}
                      onClick={() =>
                        void connectGmail({
                          forceConsent: connectionState === 'Reauthorization Required',
                        })
                      }
                      className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-[#BAE6FD] bg-white px-3 py-1.5 text-xs font-semibold text-[#0284C7] hover:bg-[#EAF4FF]"
                    >
                      <Mail className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>
                        {isBusyAuth
                          ? 'Connecting...'
                          : needsReconnect
                          ? 'Reconnect Gmail'
                          : 'Connect Gmail'}
                      </span>
                    </button>
                  )}

                  {lastExportedAttachment && canSendNow && (
                    <button
                      type="button"
                      disabled={deliveryRecord.status === 'sending'}
                      onClick={() =>
                        void sendAttachmentEmail({
                          ...lastExportedAttachment,
                          operationId: `manual-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
                        })
                      }
                      className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg bg-[#0EA5E9] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0284C7] disabled:bg-[#CBD5E1]"
                    >
                      <Send className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>
                        {deliveryRecord.status === 'sending'
                          ? 'Sending...'
                          : `Email ${lastExportedAttachment.exportType} Now`}
                      </span>
                    </button>
                  )}
                </div>
              )}

              {deliveryRecord.status !== 'idle' && (
                <div
                  role="status"
                  className={`rounded-xl border px-3.5 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2.5 ${
                    deliveryRecord.status === 'sent'
                      ? 'border-[#A7F3D0] bg-[#EAF8F0] text-[#0F766E]'
                      : deliveryRecord.status === 'sending'
                      ? 'border-[#BAE6FD] bg-[#EAF4FF] text-[#0284C7]'
                      : 'border-[#FECACA] bg-[#FFF1F0] text-[#991B1B]'
                  }`}
                >
                  <div className="space-y-0.5 min-w-0">
                    <p className="font-semibold text-[#0F172A]">
                      {deliveryRecord.status === 'sending'
                        ? `Sending ${deliveryRecord.exportType} to ${deliveryRecord.recipient}...`
                        : deliveryRecord.status === 'sent'
                        ? `Email accepted by Gmail API (${deliveryRecord.exportType}) to ${deliveryRecord.recipient}`
                        : `Email Not Sent (${deliveryRecord.exportType})`}
                    </p>
                    {deliveryRecord.messageId && (
                      <p className="font-mono-tabular text-[11px] text-[#0F766E]">
                        Gmail Message ID: {deliveryRecord.messageId}
                      </p>
                    )}
                    {deliveryRecord.errorMessage && (
                      <p className="text-[#991B1B]">{deliveryRecord.errorMessage}</p>
                    )}
                  </div>

                  {deliveryRecord.status === 'error' && lastFailedAttachment && (
                    <button
                      type="button"
                      onClick={() =>
                        void sendAttachmentEmail({
                          ...lastFailedAttachment,
                          operationId: `retry-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
                        })
                      }
                      className="min-h-[34px] inline-flex items-center gap-1 rounded-lg bg-white border border-[#FECACA] px-2.5 py-1 text-xs font-semibold text-[#DC2626] hover:bg-[#FEE2E2] shrink-0"
                    >
                      <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Retry Email</span>
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Opt-in Unmasked Export Checkbox (Strictly UNCHECKED by default) */}
            <div className="border-t border-[#EAF4FF] pt-3 space-y-2">
              <label className="inline-flex items-start gap-2.5 cursor-pointer text-xs sm:text-sm text-[#334155]">
                <input
                  type="checkbox"
                  checked={includeUnmaskedExport}
                  onChange={(e) => handleToggleUnmaskedCheckbox(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-[#CBD5E1] text-[#0EA5E9]"
                />
                <span>
                  Include unmasked values in export (use only on trusted private devices)
                </span>
              </label>

              {includeUnmaskedExport && (
                <div className="rounded-xl border border-[#FDE68A] bg-[#FFF8E5] px-3.5 py-2 text-xs text-[#92400E] flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-[#B45309] shrink-0" aria-hidden="true" />
                  <span>
                    <strong>Privacy Warning Active:</strong> Exported JSON, CSV, PDF files, and
                    emailed report attachments will include raw detected values and unmasked GPS
                    coordinates.
                  </span>
                </div>
              )}
            </div>
          </section>

          {/* Records List */}
          <section aria-label="Session report records" className="space-y-4">
            {filteredEntries.length === 0 ? (
              <div className="rounded-2xl border border-[#DCE8F5] bg-white p-6 text-center text-sm text-[#475569]">
                No records match the selected module filter.
              </div>
            ) : (
              filteredEntries.map((entry) => (
                <article
                  key={entry.id}
                  className="print-card rounded-2xl border border-[#DCE8F5] bg-white p-5 sm:p-6 space-y-4 shadow-xs"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#EAF4FF] pb-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        {renderModuleIcon(entry.module)}
                        <h2 className="text-base font-bold text-[#0F172A]">{entry.moduleTitle}</h2>
                        {entry.isDemoData && (
                          <StatusBadge tone="warning" label="DEMO DATA" icon="warning" />
                        )}
                        {entry.importedViaHandoff && (
                          <StatusBadge
                            tone="info"
                            label="Imported via Manual Phone Hand-off"
                            icon="info"
                          />
                        )}
                      </div>
                      <p className="text-xs text-[#64748B] tabular-nums">
                        Source: <strong className="text-[#334155]">{entry.sourceLabel}</strong> ·{' '}
                        {new Date(entry.createdAt).toLocaleString()}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {entry.statuses.map((st, idx) => renderStatusBadge(st, idx))}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs sm:text-sm">
                    <div className="space-y-1.5">
                      <h3 className="text-xs font-bold text-[#64748B]">
                        Detected Categories / Signals
                      </h3>
                      <ul className="list-disc pl-5 space-y-0.5 text-[#0F172A]">
                        {entry.detectedCategoriesOrSignals.map((item) => (
                          <li key={item}>{item}</li>
                        ))}
                      </ul>

                      {entry.findingDetails.length > 0 && (
                        <div className="pt-2 space-y-1">
                          <h4 className="text-xs font-bold text-[#64748B]">
                            Logged Values ({includeUnmaskedExport ? 'Unmasked Opt-In' : 'Masked'})
                          </h4>
                          <ul className="space-y-1">
                            {entry.findingDetails.map((fd, idx) => (
                              <li
                                key={`${fd.label}-${idx}`}
                                className="rounded-lg border border-[#EAF4FF] bg-[#F8FBFF] px-2.5 py-1.5 font-mono-tabular text-xs text-[#334155]"
                              >
                                <span className="font-semibold text-[#0F172A]">{fd.label}:</span>{' '}
                                {includeUnmaskedExport && fd.rawValue ? fd.rawValue : fd.maskedValue}
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>

                    <div className="space-y-3">
                      <div>
                        <h3 className="text-xs font-bold text-[#64748B]">Actions Taken</h3>
                        <ul className="mt-1 list-disc pl-5 space-y-0.5 text-[#334155]">
                          {entry.actionsTaken.map((act) => (
                            <li key={act}>{act}</li>
                          ))}
                        </ul>
                      </div>

                      <div className="rounded-xl border border-[#EAF4FF] bg-[#F8FBFF] p-3">
                        <h3 className="text-xs font-bold text-[#0F172A]">Verification Outcome</h3>
                        <p className="mt-0.5 text-xs text-[#334155]">{entry.verificationOutcome}</p>
                      </div>

                      <div className="rounded-xl border border-[#FDE68A] bg-[#FFFDF5] p-3">
                        <h3 className="text-xs font-bold text-[#B45309]">
                          Unresolved Limitations
                        </h3>
                        <ul className="mt-1 list-disc pl-4 space-y-0.5 text-xs text-[#92400E]">
                          {entry.unresolvedLimitations.map((lim) => (
                            <li key={lim}>{lim}</li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  </div>
                </article>
              ))
            )}
          </section>
        </>
      )}

      {/* Real Gmail Delivery Panel */}
      <section className="no-print rounded-2xl border border-[#DCE8F5] bg-white p-5 sm:p-6 space-y-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EAF4FF] pb-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#EAF4FF] border border-[#BAE6FD] text-[#0284C7]">
              <Mail className="w-4 h-4" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-base font-bold text-[#0F172A]">
                Gmail Report Delivery (Optional)
              </h2>
              <p className="text-xs text-[#64748B]">
                Connect once per browser session (or configure server refresh credentials in{' '}
                <code className="font-mono-tabular">.env</code>) to test or automatically email
                exported JSON, CSV, and PDF reports.
              </p>
            </div>
          </div>

          <StatusBadge
            tone={gmailBadge.tone}
            label={
              gmailUser && canSendNow
                ? `${connectionState}: ${gmailUser.email}`
                : gmailUser && needsReconnect
                ? `${connectionState} (${gmailUser.email})`
                : connectionState
            }
            icon={gmailBadge.icon}
          />
        </div>

        <div className="rounded-xl border border-[#DCE8F5] bg-[#F8FBFF] px-3.5 py-2 text-xs text-[#475569]">
          {persistentServerMode ? (
            <span>
              <strong>Auth Persistence Mode:</strong> Server-side OAuth refresh token is active
              — Gmail authorization refreshes automatically across page reloads.
            </span>
          ) : connectionState === 'Authorization Expired' || connectionState === 'Reauthorization Required' ? (
            <span className="text-[#92400E]">
              <strong>Authorization Refresh Needed:</strong> Browser session tokens are kept in
              memory only (never written to <code className="font-mono-tabular">localStorage</code>
              ). Click <strong>Reconnect Gmail</strong> once to renew send permission after reload.
            </span>
          ) : (
            <span>
              <strong>Session Persistence Mode:</strong> Once connected, your Gmail authorization
              stays active across all DOCVEIL modules and report exports for the entire browser
              session (unless the page reloads without server refresh credentials).
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
          <div className="md:col-span-5 space-y-1.5">
            <label
              htmlFor="gmail-recipient-input"
              className="block text-xs font-semibold text-[#0F172A]"
            >
              Recipient Email Address
            </label>
            <input
              id="gmail-recipient-input"
              type="email"
              value={recipientEmail}
              onChange={(e) => setRecipientEmail(e.target.value)}
              placeholder="recipient@example.com"
              className="w-full min-h-[42px] rounded-xl border border-[#CBD5E1] bg-[#F8FBFF] px-3.5 py-2 text-sm text-[#0F172A] focus:border-[#0EA5E9] focus:bg-white focus:outline-none"
            />
          </div>

          <div className="md:col-span-7 flex flex-wrap items-center gap-2.5">
            {(!gmailUser || needsReconnect) && !persistentServerMode ? (
              <button
                type="button"
                disabled={isBusyAuth}
                onClick={() =>
                  void connectGmail({
                    forceConsent: connectionState === 'Reauthorization Required',
                  })
                }
                className="min-h-[42px] inline-flex items-center gap-2.5 rounded-xl border border-[#CBD5E1] bg-white px-4 py-2 text-sm font-semibold text-[#0F172A] hover:bg-[#F8FBFF] shadow-xs transition-colors"
              >
                <svg className="w-4 h-4 shrink-0" viewBox="0 0 48 48" aria-hidden="true">
                  <path
                    fill="#EA4335"
                    d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                  />
                  <path
                    fill="#4285F4"
                    d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                  />
                  <path
                    fill="#34A853"
                    d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                  />
                </svg>
                <span>
                  {isBusyAuth
                    ? connectionState === 'Refreshing Authorization'
                      ? 'Refreshing Authorization...'
                      : 'Connecting Google...'
                    : needsReconnect
                    ? 'Reconnect Gmail'
                    : 'Sign in with Google (Connect Gmail)'}
                </span>
              </button>
            ) : (
              gmailUser &&
              !persistentServerMode && (
                <button
                  type="button"
                  onClick={() => void disconnectGmail()}
                  className="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl border border-[#DCE8F5] bg-white px-3.5 py-2 text-xs sm:text-sm font-semibold text-[#334155] hover:bg-[#FFF1F0] hover:text-[#DC2626]"
                >
                  <LogOut className="w-4 h-4" aria-hidden="true" />
                  <span>Disconnect Gmail</span>
                </button>
              )
            )}

            <button
              type="button"
              disabled={!canSendNow || deliveryRecord.status === 'sending'}
              onClick={() => setTestEmailConfirmOpen(true)}
              className="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl bg-[#0EA5E9] px-4 py-2 text-xs sm:text-sm font-semibold text-white hover:bg-[#0284C7] disabled:bg-[#CBD5E1] disabled:text-[#475569] transition-colors"
            >
              <Send className="w-4 h-4" aria-hidden="true" />
              <span>Send Test Email</span>
            </button>
          </div>
        </div>

        {authError && (
          <div
            role="alert"
            className="rounded-xl border border-[#FECACA] bg-[#FFF1F0] px-4 py-2.5 text-xs text-[#991B1B]"
          >
            {authError}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#EAF4FF] pt-3">
          <label className="inline-flex items-start gap-2.5 cursor-pointer text-xs sm:text-sm text-[#334155]">
            <input
              type="checkbox"
              checked={autoEmailOnExport}
              onChange={(e) => handleToggleAutoEmail(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-[#CBD5E1] text-[#0EA5E9]"
            />
            <span>
              <strong>Automatically email every report export</strong> — sends a single Gmail message
              attaching the exported JSON, CSV, or PDF report file whenever you export. Local
              downloads still succeed even if email delivery fails. Never emails raw documents or
              photos.
            </span>
          </label>
        </div>

        {/* Last Email Delivery Status */}
        {deliveryRecord.status !== 'idle' && (
          <div
            role="status"
            className={`rounded-xl border p-3.5 text-xs sm:text-sm flex flex-wrap items-center justify-between gap-3 ${
              deliveryRecord.status === 'sent'
                ? 'border-[#A7F3D0] bg-[#EAF8F0] text-[#0F766E]'
                : deliveryRecord.status === 'sending'
                ? 'border-[#BAE6FD] bg-[#EAF4FF] text-[#0284C7]'
                : 'border-[#FECACA] bg-[#FFF1F0] text-[#991B1B]'
            }`}
          >
            <div className="space-y-0.5">
              <p className="font-semibold text-[#0F172A]">
                {deliveryRecord.status === 'sending'
                  ? `Sending ${deliveryRecord.exportType} to ${deliveryRecord.recipient}...`
                  : deliveryRecord.status === 'sent'
                  ? `Email accepted by Gmail API for delivery (${deliveryRecord.exportType}) to ${deliveryRecord.recipient}`
                  : `Email Delivery Failed (${deliveryRecord.exportType})`}
              </p>
              {deliveryRecord.messageId && (
                <p className="text-xs font-mono-tabular text-[#0F766E]">
                  Gmail Message ID: {deliveryRecord.messageId} ·{' '}
                  {deliveryRecord.timestamp ? new Date(deliveryRecord.timestamp).toLocaleTimeString() : ''}
                </p>
              )}
              {deliveryRecord.errorMessage && (
                <p className="text-xs text-[#991B1B]">{deliveryRecord.errorMessage}</p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {deliveryRecord.status === 'error' && needsReconnect && !persistentServerMode && (
                <button
                  type="button"
                  onClick={() => void connectGmail({ forceConsent: true })}
                  className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl bg-white border border-[#FDE68A] px-3 py-1.5 text-xs font-semibold text-[#B45309] hover:bg-[#FFF8E5]"
                >
                  <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Reconnect Gmail</span>
                </button>
              )}
              {deliveryRecord.status === 'error' && lastFailedAttachment && (
                <button
                  type="button"
                  onClick={() =>
                    void sendAttachmentEmail({
                      ...lastFailedAttachment,
                      operationId: `retry-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
                    })
                  }
                  className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl bg-white border border-[#FECACA] px-3 py-1.5 text-xs font-semibold text-[#DC2626] hover:bg-[#FEE2E2]"
                >
                  <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Retry Email Delivery</span>
                </button>
              )}
            </div>
          </div>
        )}
      </section>

      {/* Confirm Unmasked Opt-In Dialog */}
      <ConfirmDialog
        open={unmaskedConfirmOpen}
        title="Include Unmasked Values in Exports?"
        description="Unmasking exposes raw personal findings (such as emails, phone numbers, PAN strings, and exact GPS coordinates) inside downloaded JSON/CSV/PDF reports and any emailed report attachments."
        confirmLabel="Yes, Include Unmasked Values"
        cancelLabel="Keep Values Masked (Recommended)"
        tone="warning"
        onCancel={() => setUnmaskedConfirmOpen(false)}
        onConfirm={() => {
          setUnmaskedConfirmOpen(false);
          setIncludeUnmaskedExport(true);
        }}
      />

      {/* Confirm Sending Test Email Dialog */}
      <ConfirmDialog
        open={testEmailConfirmOpen}
        title="Send Test Email via Gmail?"
        description={`DOCVEIL will send a verification email from ${
          gmailUser?.email ?? 'your connected Gmail'
        } to "${recipientEmail.trim() || '(no recipient entered)'}".`}
        confirmLabel="Send Test Email Now"
        cancelLabel="Cancel"
        tone="info"
        onCancel={() => setTestEmailConfirmOpen(false)}
        onConfirm={() => {
          setTestEmailConfirmOpen(false);
          void sendTestEmail();
        }}
      />

      {/* Clear Session Confirmation Modal */}
      <ConfirmDialog
        open={clearDialogOpen}
        title="Clear All Session Data?"
        description="This permanently deletes all report records, resets all four DOCVEIL modules, and revokes any temporary browser image previews in memory."
        confirmLabel="Yes, Clear Session Data"
        cancelLabel="Keep Session"
        tone="caution"
        onCancel={() => setClearDialogOpen(false)}
        onConfirm={() => {
          setClearDialogOpen(false);
          clearSessionData();
        }}
      />
    </div>
  );
};
