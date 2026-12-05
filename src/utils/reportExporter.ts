import { jsPDF } from 'jspdf';
import type { ReportEntry } from '../types/docveil';
import { downloadFile, type DownloadResult } from './download';

export function formatReportFilename(
  ext: 'json' | 'csv' | 'pdf',
  date: Date = new Date()
): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const yyyy = date.getFullYear();
  const mm = pad(date.getMonth() + 1);
  const dd = pad(date.getDate());
  const hh = pad(date.getHours());
  const min = pad(date.getMinutes());
  return `DOCVEIL_Report_${yyyy}-${mm}-${dd}_${hh}-${min}.${ext}`;
}

export function escapeCsvCell(value: unknown): string {
  const str = value === null || value === undefined ? '' : String(value);
  // Prevent spreadsheet formula execution if cell starts with =, +, -, @
  const safe = /^[=+\-@]/.test(str) ? `'${str}` : str;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function buildReportJson(entries: ReportEntry[], includeUnmasked: boolean): string {
  const payload = {
    application: 'DOCVEIL — Intelligent Digital Privacy Protection System',
    exportedAt: new Date().toISOString(),
    privacyMode: includeUnmasked
      ? 'UNMASKED VALUES INCLUDED (User Opt-In)'
      : 'MASKED BY DEFAULT (Privacy-Safe Export)',
    notice:
      'All inspection and verification checks were performed locally in the browser unless optional AI image editing was explicitly requested. Verification checks supported automated patterns/metadata only and do not guarantee complete privacy removal or website safety.',
    totalRecords: entries.length,
    records: entries.map((entry) => ({
      id: entry.id,
      createdAt: entry.createdAt,
      module: entry.moduleTitle,
      sourceLabel: entry.sourceLabel,
      isDemoData: entry.isDemoData,
      importedViaHandoff: Boolean(entry.importedViaHandoff),
      detectedCategoriesOrSignals: entry.detectedCategoriesOrSignals,
      findings: entry.findingDetails.map((f) => ({
        label: f.label,
        value: includeUnmasked && f.rawValue ? f.rawValue : f.maskedValue,
      })),
      actionsTaken: entry.actionsTaken,
      statuses: entry.statuses,
      verificationOutcome: entry.verificationOutcome,
      unresolvedLimitations: entry.unresolvedLimitations,
      counts: entry.counts,
    })),
  };

  return JSON.stringify(payload, null, 2);
}

export function buildReportCsv(entries: ReportEntry[], includeUnmasked: boolean): string {
  const headers = [
    'Record ID',
    'Timestamp (ISO)',
    'Module',
    'Source Label',
    'Demo Data',
    'Imported via Hand-off',
    'Detected Categories / Signals',
    'Findings',
    'Actions Taken',
    'Statuses',
    'Verification Outcome',
    'Unresolved Limitations',
  ];

  const rows = entries.map((entry) => {
    const findingsSummary = entry.findingDetails
      .map((f) => `${f.label}: ${includeUnmasked && f.rawValue ? f.rawValue : f.maskedValue}`)
      .join(' | ');

    return [
      entry.id,
      entry.createdAt,
      entry.moduleTitle,
      entry.sourceLabel,
      entry.isDemoData ? 'DEMO DATA' : 'Real Session',
      entry.importedViaHandoff ? 'Yes' : 'No',
      entry.detectedCategoriesOrSignals.join('; '),
      findingsSummary || 'None',
      entry.actionsTaken.join('; '),
      entry.statuses.join('; '),
      entry.verificationOutcome,
      entry.unresolvedLimitations.join('; '),
    ]
      .map(escapeCsvCell)
      .join(',');
  });

  return [headers.map(escapeCsvCell).join(','), ...rows].join('\r\n');
}

export function buildReportPdfBlob(
  entries: ReportEntry[],
  includeUnmasked: boolean,
  filterLabel: string
): Blob {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 44;
  const maxTextWidth = pageWidth - margin * 2;
  let y = 48;

  const ensureSpace = (needed: number) => {
    if (y + needed > pageHeight - 52) {
      doc.addPage();
      y = 48;
    }
  };

  const addWrappedLines = (
    text: string,
    fontSize: number,
    options?: { bold?: boolean; color?: [number, number, number]; indent?: number; lineGap?: number }
  ) => {
    const indent = options?.indent ?? 0;
    const lineGap = options?.lineGap ?? fontSize * 1.4;
    doc.setFont('helvetica', options?.bold ? 'bold' : 'normal');
    doc.setFontSize(fontSize);
    if (options?.color) {
      doc.setTextColor(...options.color);
    } else {
      doc.setTextColor(15, 23, 42);
    }
    const wrapped = doc.splitTextToSize(text, maxTextWidth - indent) as string[];
    for (const line of wrapped) {
      ensureSpace(lineGap);
      doc.text(line, margin + indent, y);
      y += lineGap;
    }
  };

  // Title banner
  doc.setFillColor(234, 244, 255);
  doc.roundedRect(margin, y - 16, maxTextWidth, 68, 6, 6, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.setTextColor(15, 23, 42);
  doc.text('DOCVEIL — Digital Privacy & Verification Report', margin + 14, y + 8);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(51, 65, 85);
  doc.text(
    `Generated: ${new Date().toLocaleString()}   |   Scope: ${filterLabel}   |   Records: ${entries.length}`,
    margin + 14,
    y + 26
  );
  doc.text(
    `Privacy Mode: ${includeUnmasked ? 'UNMASKED OPT-IN (Handle with care)' : 'MASKED BY DEFAULT (Privacy-Safe)'}`,
    margin + 14,
    y + 40
  );
  y += 72;

  // Summary KPIs
  const totalDetected = entries.reduce((sum, e) => sum + e.counts.detected, 0);
  const totalProtected = entries.reduce((sum, e) => sum + e.counts.protected, 0);
  const totalVerified = entries.filter((e) => e.statuses.includes('verified-after-export')).length;

  addWrappedLines(
    `Summary Totals — Scans: ${entries.length}  |  Findings / Signals: ${totalDetected}  |  Items Protected: ${totalProtected}  |  Verified Exports: ${totalVerified}`,
    10.5,
    { bold: true, color: [2, 132, 199] }
  );
  y += 8;

  // Records
  entries.forEach((entry, idx) => {
    ensureSpace(120);
    doc.setDrawColor(220, 232, 245);
    doc.line(margin, y, pageWidth - margin, y);
    y += 16;

    const demoTag = entry.isDemoData ? ' [DEMO DATA]' : '';
    addWrappedLines(
      `${idx + 1}. ${entry.moduleTitle}${demoTag} — ${entry.sourceLabel}`,
      11.5,
      { bold: true, color: [15, 23, 42] }
    );
    addWrappedLines(
      `Recorded: ${new Date(entry.createdAt).toLocaleString()}  |  Statuses: ${entry.statuses.join(', ')}`,
      9,
      { color: [100, 116, 139] }
    );

    addWrappedLines(
      `Detected Categories / Signals: ${entry.detectedCategoriesOrSignals.join('; ')}`,
      9.5,
      { indent: 8 }
    );

    if (entry.findingDetails.length > 0) {
      addWrappedLines('Logged Findings:', 9.5, { bold: true, indent: 8 });
      entry.findingDetails.forEach((fd) => {
        const val = includeUnmasked && fd.rawValue ? fd.rawValue : fd.maskedValue;
        addWrappedLines(`- ${fd.label}: ${val}`, 9, { indent: 16, color: [51, 65, 85] });
      });
    }

    addWrappedLines(`Actions Taken: ${entry.actionsTaken.join('; ')}`, 9.5, { indent: 8 });
    addWrappedLines(`Verification Outcome: ${entry.verificationOutcome}`, 9.5, {
      indent: 8,
      color: [15, 118, 110],
    });
    if (entry.unresolvedLimitations.length > 0) {
      addWrappedLines(
        `Limitations: ${entry.unresolvedLimitations.join(' ')}`,
        8.8,
        { indent: 8, color: [146, 64, 14] }
      );
    }
    y += 8;
  });

  // Footer disclaimer
  ensureSpace(46);
  doc.setDrawColor(220, 232, 245);
  doc.line(margin, y, pageWidth - margin, y);
  y += 14;
  addWrappedLines(
    'Disclaimer: DOCVEIL performs inspection and verification locally in your browser (except explicitly approved AI image edits). Verification checks supported patterns and EXIF fields only and never guarantees complete privacy protection or website safety.',
    8.5,
    { color: [100, 116, 139] }
  );

  const blob = doc.output('blob');
  if (!blob || blob.size <= 0) {
    throw new Error('File generation failed: generated PDF report was empty.');
  }
  return blob;
}

export async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function triggerBlobDownload(blob: Blob, filename: string): DownloadResult {
  return downloadFile(blob, filename);
}
