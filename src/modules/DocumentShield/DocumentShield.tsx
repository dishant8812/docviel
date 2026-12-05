import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Download,
  Eye,
  EyeOff,
  FileCheck2,
  FileText,
  FlaskConical,
  Highlighter,
  Info,
  PenTool,
  Plus,
  RotateCcw,
  ScanSearch,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import { useSession } from '../../context/SessionContext';
import { StepIndicator } from '../../components/common/StepIndicator';
import { StatusBadge } from '../../components/common/StatusBadge';
import type {
  BoundingBox,
  DocumentProtectionMode,
  DocumentTextFinding,
  GeneratedDocumentOutputs,
  ManualRedactionBox,
  ParsedDocumentData,
  PatternCategory,
  WorkflowStep,
} from '../../types/docveil';
import { formatBytes, validateDocumentFile } from '../../utils/fileValidation';
import { maskSensitiveValue, PATTERN_CATEGORY_LABELS } from '../../utils/patternDetection';
import { generateProtectedDocumentExport, parseDocumentFile } from '../../utils/documentProcessor';
import {
  generateSyntheticDocxSample,
  generateSyntheticPdfSample,
  generateSyntheticTxtSample,
} from '../../utils/syntheticDemo';
import { DownloadStatusBanner } from '../../components/common/DownloadStatusBanner';
import { downloadFile, type DownloadResult } from '../../utils/download';

type ScanPhase = 'idle' | 'scanning' | 'ready' | 'error';

const CATEGORY_ORDER: PatternCategory[] = ['email', 'mobile', 'pan', 'twelve-digit'];

function renderSegmentWithInlineOverlay(
  text: string,
  terms: string[],
  previewMode: DocumentProtectionMode
): React.ReactNode {
  const uniqueTerms = Array.from(new Set(terms.map((t) => t.trim()).filter(Boolean))).sort(
    (a, b) => b.length - a.length
  );
  if (uniqueTerms.length === 0) return text;

  const escaped = uniqueTerms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  const regex = new RegExp(`(${escaped})`, 'g');
  const parts = text.split(regex);

  return parts.map((part, idx) => {
    if (!uniqueTerms.includes(part)) {
      return <React.Fragment key={idx}>{part}</React.Fragment>;
    }
    if (previewMode === 'redact') {
      return (
        <span
          key={idx}
          className="inline-block rounded bg-[#0F172A] px-1.5 py-0.5 font-mono-tabular text-xs font-semibold text-white mx-0.5"
        >
          [REDACTED]
        </span>
      );
    }
    return (
      <mark
        key={idx}
        className="rounded bg-[#FEF08A] border border-[#FACC15] px-1 py-0.5 text-[#0F172A]"
      >
        {part}
      </mark>
    );
  });
}

export const DocumentShield: React.FC = () => {
  const {
    addReportEntry,
    demoMode,
    registerCleanup,
    sessionEpoch,
    setActiveModule,
    unregisterCleanup,
  } = useSession();

  const [file, setFile] = useState<File | null>(null);
  const [isDemoSample, setIsDemoSample] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [redirectToMetadata, setRedirectToMetadata] = useState(false);

  const [scanPhase, setScanPhase] = useState<ScanPhase>('idle');
  const [scanProgress, setScanProgress] = useState<number>(0);
  const [scanStatusText, setScanStatusText] = useState<string>('');
  const [parsedDoc, setParsedDoc] = useState<ParsedDocumentData | null>(null);
  const [findings, setFindings] = useState<DocumentTextFinding[]>([]);
  const [revealedIds, setRevealedIds] = useState<Record<string, boolean>>({});

  // Manual sensitive term entry (for TXT/DOCX/PDF text)
  const [manualTermInput, setManualTermInput] = useState('');
  const [manualTermError, setManualTermError] = useState<string | null>(null);

  // PDF multi-page & manual visual redaction box drawing
  const [activePdfPageIndex, setActivePdfPageIndex] = useState<number>(0);
  const [drawMode, setDrawMode] = useState<boolean>(false);
  const [manualPdfBoxes, setManualPdfBoxes] = useState<Record<number, ManualRedactionBox[]>>({});
  const [dragBox, setDragBox] = useState<{
    startX: number;
    startY: number;
    currentX: number;
    currentY: number;
  } | null>(null);

  // Action differentiation: Highlight vs Permanent Redact
  const [protectionMode, setProtectionMode] = useState<DocumentProtectionMode>('redact');
  const [generating, setGenerating] = useState(false);
  const [outputs, setOutputs] = useState<GeneratedDocumentOutputs | null>(null);
  const [lastDownload, setLastDownload] = useState<DownloadResult | null>(null);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [reportLogged, setReportLogged] = useState(false);
  const [isDraggingFile, setIsDraggingFile] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pdfOverlayRef = useRef<HTMLDivElement | null>(null);

  const resetWorkspace = useCallback(() => {
    setFile(null);
    setIsDemoSample(false);
    setValidationError(null);
    setRedirectToMetadata(false);
    setScanPhase('idle');
    setScanProgress(0);
    setScanStatusText('');
    setParsedDoc(null);
    setFindings([]);
    setRevealedIds({});
    setManualTermInput('');
    setManualTermError(null);
    setActivePdfPageIndex(0);
    setDrawMode(false);
    setManualPdfBoxes({});
    setDragBox(null);
    setProtectionMode('redact');
    setGenerating(false);
    setOutputs(null);
    setLastDownload(null);
    setReviewOpen(false);
    setReportLogged(false);
  }, []);

  useEffect(() => {
    registerCleanup('document-shield', resetWorkspace);
    return () => {
      unregisterCleanup('document-shield');
    };
  }, [registerCleanup, unregisterCleanup, resetWorkspace]);

  useEffect(() => {
    if (sessionEpoch > 0) {
      resetWorkspace();
    }
  }, [sessionEpoch, resetWorkspace]);

  const handleSelectedFile = useCallback(
    async (incoming: File, demoFlag = false) => {
      resetWorkspace();
      const validation = validateDocumentFile(incoming, { maxSizeMb: 25 });
      if (!validation.valid || !validation.kind) {
        setValidationError(validation.error ?? 'Unsupported document file.');
        setRedirectToMetadata(Boolean(validation.redirectToMetadataShield));
        return;
      }

      setFile(incoming);
      setIsDemoSample(demoFlag);
      setScanPhase('scanning');
      setScanProgress(10);
      setScanStatusText(`Opening ${validation.kind.toUpperCase()} document locally...`);

      try {
        const parsed = await parseDocumentFile(incoming, validation.kind, (pct, status) => {
          setScanProgress(pct);
          setScanStatusText(status);
        });
        setParsedDoc(parsed);
        setFindings(parsed.findings);
        setScanPhase('ready');
        setScanProgress(100);
        setScanStatusText('Local document scan complete.');
      } catch (err) {
        setScanPhase('error');
        setValidationError(
          err instanceof Error
            ? err.message
            : 'Unable to parse the selected document locally. It may be corrupted or password-protected.'
        );
      }
    },
    [resetWorkspace]
  );

  const handleLoadDemoSample = async (kind: 'txt' | 'pdf' | 'docx') => {
    setValidationError(null);
    setRedirectToMetadata(false);
    try {
      const sampleFile =
        kind === 'txt'
          ? generateSyntheticTxtSample()
          : kind === 'pdf'
          ? await generateSyntheticPdfSample()
          : await generateSyntheticDocxSample();
      await handleSelectedFile(sampleFile, true);
    } catch (err) {
      setValidationError(
        err instanceof Error ? err.message : 'Could not build synthetic demo document.'
      );
    }
  };

  const activeFindings = useMemo(() => findings.filter((f) => !f.dismissed), [findings]);
  const selectedFindings = useMemo(
    () => activeFindings.filter((f) => f.selected),
    [activeFindings]
  );

  const selectedTerms = useMemo(
    () => selectedFindings.map((f) => f.rawValue),
    [selectedFindings]
  );

  const totalManualPdfBoxCount = useMemo(
    () => Object.values(manualPdfBoxes).reduce((sum, arr) => sum + arr.length, 0),
    [manualPdfBoxes]
  );

  const totalItemsQueued = selectedFindings.length + totalManualPdfBoxCount;

  const categoryCounts = useMemo(() => {
    const counts: Record<PatternCategory, number> = {
      email: 0,
      mobile: 0,
      pan: 0,
      'twelve-digit': 0,
    };
    for (const f of activeFindings) {
      if (f.category !== 'manual') {
        counts[f.category] += 1;
      }
    }
    return counts;
  }, [activeFindings]);

  const toggleFindingSelected = (id: string) => {
    setFindings((prev) => prev.map((f) => (f.id === id ? { ...f, selected: !f.selected } : f)));
    setOutputs(null);
    setReportLogged(false);
  };

  const dismissFinding = (id: string) => {
    setFindings((prev) =>
      prev.map((f) => (f.id === id ? { ...f, dismissed: true, selected: false } : f))
    );
    setOutputs(null);
    setReportLogged(false);
  };

  const handleAddManualTerm = (e: React.FormEvent) => {
    e.preventDefault();
    if (!parsedDoc) return;
    const trimmed = manualTermInput.trim();
    if (trimmed.length < 2) {
      setManualTermError('Enter at least 2 characters to target for protection.');
      return;
    }
    if (!parsedDoc.fullText.includes(trimmed)) {
      setManualTermError(
        `Exact phrase "${trimmed}" was not found in extracted text (case-sensitive). For scanned images inside PDFs, use Draw Manual Redaction Box.`
      );
      return;
    }
    const alreadyExists = activeFindings.some((f) => f.rawValue === trimmed);
    if (alreadyExists) {
      setManualTermError('This exact term is already listed in findings.');
      return;
    }

    setManualTermError(null);
    const masked =
      trimmed.length <= 4
        ? '*'.repeat(trimmed.length)
        : `${trimmed.slice(0, 2)}${'*'.repeat(Math.min(8, trimmed.length - 3))}${trimmed.slice(-1)}`;

    // If PDF with searchable lines, try finding matching segment/bbox on pages too
    const newFinding: DocumentTextFinding = {
      id: `doc-manual-${Date.now().toString(36)}`,
      category: 'manual',
      label: 'Manual sensitive term',
      rawValue: trimmed,
      maskedValue: masked,
      pageIndex: activePdfPageIndex,
      segmentId: 'manual',
      selected: true,
      dismissed: false,
      source: 'manual',
    };

    setFindings((prev) => [...prev, newFinding]);
    setManualTermInput('');
    setOutputs(null);
    setReportLogged(false);
  };

  // PDF manual box drawing handlers
  const activePdfPage = parsedDoc?.kind === 'pdf' ? parsedDoc.pages[activePdfPageIndex] : undefined;
  const activePageManualBoxes = manualPdfBoxes[activePdfPageIndex] ?? [];

  const getRelativePointerCoords = (clientX: number, clientY: number) => {
    if (!pdfOverlayRef.current) return null;
    const rect = pdfOverlayRef.current.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return {
      xPct: Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)),
      yPct: Math.max(0, Math.min(1, (clientY - rect.top) / rect.height)),
    };
  };

  const handlePdfPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!drawMode || !activePdfPage) return;
    const pt = getRelativePointerCoords(e.clientX, e.clientY);
    if (!pt) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic event limitation
    }
    setDragBox({ startX: pt.xPct, startY: pt.yPct, currentX: pt.xPct, currentY: pt.yPct });
  };

  const handlePdfPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!drawMode || !dragBox) return;
    const pt = getRelativePointerCoords(e.clientX, e.clientY);
    if (!pt) return;
    setDragBox((prev) => (prev ? { ...prev, currentX: pt.xPct, currentY: pt.yPct } : null));
  };

  const handlePdfPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!drawMode || !dragBox || !activePdfPage) {
      setDragBox(null);
      return;
    }
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
    }

    const minX = Math.min(dragBox.startX, dragBox.currentX);
    const minY = Math.min(dragBox.startY, dragBox.currentY);
    const widthPct = Math.abs(dragBox.currentX - dragBox.startX);
    const heightPct = Math.abs(dragBox.currentY - dragBox.startY);
    setDragBox(null);

    if (widthPct < 0.015 || heightPct < 0.015) return;

    const bbox: BoundingBox = {
      x: Math.round(minX * activePdfPage.width),
      y: Math.round(minY * activePdfPage.height),
      width: Math.round(widthPct * activePdfPage.width),
      height: Math.round(heightPct * activePdfPage.height),
    };

    setManualPdfBoxes((prev) => {
      const existing = prev[activePdfPageIndex] ?? [];
      return {
        ...prev,
        [activePdfPageIndex]: [
          ...existing,
          {
            id: `pdf-manual-${Date.now().toString(36)}-${existing.length + 1}`,
            label: `Page ${activePdfPageIndex + 1} box #${existing.length + 1}`,
            bbox,
          },
        ],
      };
    });
    setOutputs(null);
    setReportLogged(false);
  };

  const handleGenerateProtectedDocument = async () => {
    if (!parsedDoc || totalItemsQueued === 0) return;
    setGenerating(true);
    setValidationError(null);
    setReportLogged(false);

    try {
      const res = await generateProtectedDocumentExport({
        parsedDoc,
        selectedFindings,
        manualPdfBoxes,
        mode: protectionMode,
      });
      setOutputs(res);
      setLastDownload(null);
      setReviewOpen(true);
    } catch (err) {
      setValidationError(
        err instanceof Error ? err.message : 'Failed to generate protected document.'
      );
    } finally {
      setGenerating(false);
    }
  };

  const handleLogToReportCenter = () => {
    if (!file || !parsedDoc) return;
    const categories = Array.from(new Set(activeFindings.map((f) => f.label)));
    if (totalManualPdfBoxCount > 0) {
      categories.push(`Manual PDF redaction region (${totalManualPdfBoxCount})`);
    }

    const statuses: Array<
      'detected' | 'user-confirmed' | 'protected' | 'verified-after-export' | 'not-verified-unavailable'
    > = [];
    if (activeFindings.length > 0) statuses.push('detected');
    if (totalItemsQueued > 0) statuses.push('user-confirmed');
    if (outputs && outputs.mode === 'redact') statuses.push('protected');
    if (outputs && outputs.mode === 'redact' && outputs.verification.remainingMatchCount === 0) {
      statuses.push('verified-after-export');
    } else if (!outputs || outputs.mode === 'highlight' || outputs.verification.remainingMatchCount < 0) {
      statuses.push('not-verified-unavailable');
    }

    addReportEntry({
      module: 'document-shield',
      moduleTitle: 'Document Shield',
      sourceLabel: file.name,
      isDemoData: isDemoSample,
      detectedCategoriesOrSignals:
        categories.length > 0 ? categories : ['No supported patterns detected'],
      findingDetails: activeFindings.map((f) => ({
        label: f.label,
        maskedValue: f.maskedValue || maskSensitiveValue('email', f.rawValue),
        rawValue: f.rawValue,
      })),
      actionsTaken: [
        `Parsed ${parsedDoc.kind.toUpperCase()} locally${
          parsedDoc.usedOcrFallback ? ' (with OCR fallback for scanned PDF pages)' : ''
        }`,
        `${selectedFindings.length} pattern/term item(s) selected`,
        ...(totalManualPdfBoxCount > 0
          ? [`${totalManualPdfBoxCount} manual PDF region box(es) drawn`]
          : []),
        outputs
          ? outputs.mode === 'redact'
            ? `Generated permanently protected export (${outputs.primaryFilename})${
                outputs.usedPdfFallbackForDocx ? ' via PDF fallback' : ''
              }`
            : `Generated highlighted review copy (${outputs.primaryFilename})`
          : 'No protected document generated yet',
      ],
      statuses,
      verificationOutcome: outputs
        ? outputs.verification.summaryText
        : 'Protected document has not been generated/verified yet.',
      unresolvedLimitations: [
        'Automated scanning checks email, Indian mobile, PAN-format, and 12-digit patterns only; custom personal details require manual selection or PDF boxes.',
        ...(parsedDoc.kind === 'pdf' && outputs?.mode === 'redact'
          ? ['Protected PDFs are flattened into page images so redacted text cannot remain hidden in an underlying PDF text layer.']
          : []),
        ...(outputs?.usedPdfFallbackForDocx && outputs.fallbackReason
          ? [outputs.fallbackReason]
          : []),
      ],
      counts: {
        detected: activeFindings.length,
        protected: outputs && outputs.mode === 'redact' ? totalItemsQueued : 0,
        verified:
          outputs && outputs.mode === 'redact' && outputs.verification.remainingMatchCount === 0
            ? 1
            : 0,
      },
    });
    setReportLogged(true);
  };

  const currentStep: WorkflowStep = reportLogged
    ? 'report'
    : outputs?.verification
    ? 'verify'
    : outputs
    ? 'protect'
    : scanPhase === 'ready'
    ? 'review'
    : scanPhase === 'scanning'
    ? 'scan'
    : 'select';

  return (
    <div className="space-y-6">
      {/* Header & Step Bar */}
      <div className="rounded-2xl border border-[#DCE8F5] bg-white p-5 sm:p-6 shadow-xs space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="font-display text-2xl font-bold text-[#0F172A]">Document Shield</h1>
              {isDemoSample && <StatusBadge tone="warning" label="DEMO DATA" icon="warning" />}
              <StatusBadge tone="info" label="TXT · PDF · DOCX Local Scanner" icon="shield" />
            </div>
            <p className="text-sm text-[#334155]">
              Scan plain text, PDFs (including scanned PDF OCR fallback), and Microsoft Word DOCX
              documents locally in your browser. Highlight findings for review or permanently redact
              sensitive data before sharing.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleLoadDemoSample('txt')}
              className="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl border border-[#FDE68A] bg-[#FFF8E5] px-3.5 py-2 text-xs sm:text-sm font-semibold text-[#B45309] hover:bg-[#FEF3C7] transition-colors whitespace-nowrap"
            >
              <FlaskConical className="w-4 h-4" aria-hidden="true" />
              <span>Demo TXT</span>
            </button>
            <button
              type="button"
              onClick={() => void handleLoadDemoSample('pdf')}
              className="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl border border-[#FDE68A] bg-[#FFF8E5] px-3.5 py-2 text-xs sm:text-sm font-semibold text-[#B45309] hover:bg-[#FEF3C7] transition-colors whitespace-nowrap"
            >
              <FlaskConical className="w-4 h-4" aria-hidden="true" />
              <span>Demo PDF</span>
            </button>
            <button
              type="button"
              onClick={() => void handleLoadDemoSample('docx')}
              className="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl border border-[#FDE68A] bg-[#FFF8E5] px-3.5 py-2 text-xs sm:text-sm font-semibold text-[#B45309] hover:bg-[#FEF3C7] transition-colors whitespace-nowrap"
            >
              <FlaskConical className="w-4 h-4" aria-hidden="true" />
              <span>Demo DOCX</span>
            </button>
            {file && (
              <button
                type="button"
                onClick={resetWorkspace}
                className="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl border border-[#DCE8F5] bg-white px-3.5 py-2 text-xs sm:text-sm font-medium text-[#334155] hover:bg-[#F2F8FF] transition-colors whitespace-nowrap"
              >
                <RotateCcw className="w-4 h-4" aria-hidden="true" />
                <span>Remove / Replace File</span>
              </button>
            )}
          </div>
        </div>

        <StepIndicator currentStep={currentStep} />

        {demoMode && !file && (
          <div className="rounded-xl border border-[#FDE68A] bg-[#FFF8E5] px-4 py-3 text-xs sm:text-sm text-[#92400E]">
            <strong>Demo Helper Active:</strong> Choose <strong>Demo TXT</strong>,{' '}
            <strong>Demo PDF</strong>, or <strong>Demo DOCX</strong> above to test DOCVEIL&apos;s
            document-file inspection, permanent redaction, and re-verification locally.
          </div>
        )}
      </div>

      {/* Validation Error Banner (including helpful image -> Metadata Shield redirect) */}
      {validationError && (
        <div
          role="alert"
          className="rounded-2xl border border-[#FECACA] bg-[#FFF1F0] p-4 sm:p-5 flex flex-wrap items-start justify-between gap-4 text-sm"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-[#DC2626] shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <p className="font-semibold text-[#0F172A]">Document could not be loaded here</p>
              <p className="mt-0.5 text-[#334155]">{validationError}</p>
            </div>
          </div>

          {redirectToMetadata && (
            <button
              type="button"
              onClick={() => setActiveModule('metadata-shield')}
              className="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl bg-[#0D9488] px-4 py-2 text-xs sm:text-sm font-semibold text-white hover:bg-[#0F766E]"
            >
              <span>Open Metadata Shield</span>
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </button>
          )}
        </div>
      )}

      {/* Upload Dropzone */}
      {!file && (
        <section className="rounded-2xl border border-[#DCE8F5] bg-white p-6 sm:p-10 shadow-xs">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDraggingFile(true);
            }}
            onDragLeave={() => setIsDraggingFile(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDraggingFile(false);
              const dropped = e.dataTransfer.files?.[0];
              if (dropped) void handleSelectedFile(dropped, false);
            }}
            className={`rounded-2xl border-2 border-dashed p-8 sm:p-12 text-center transition-colors ${
              isDraggingFile ? 'border-[#0EA5E9] bg-[#EAF4FF]' : 'border-[#CBD5E1] bg-[#F8FBFF]'
            }`}
          >
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#E8FAFA] border border-[#BAE6FD] text-[#0284C7]">
              <FileText className="w-7 h-7" aria-hidden="true" />
            </div>

            <h2 className="mt-4 font-display text-xl sm:text-2xl font-bold text-[#0F172A]">
              Upload a Document
            </h2>
            <p className="mt-1.5 text-sm font-semibold text-[#0284C7]">
              Supported formats: TXT, PDF and Word DOCX
            </p>
            <p className="mx-auto mt-2 max-w-xl text-sm text-[#475569]">
              Drag and drop a document file here or click Upload Document. Files are processed
              locally in browser memory. For photos or image files (JPG/PNG), use{' '}
              <button
                type="button"
                onClick={() => setActiveModule('metadata-shield')}
                className="font-semibold text-[#0F766E] underline hover:text-[#0D9488]"
              >
                Metadata Shield
              </button>
              . Legacy <code className="font-mono-tabular">.doc</code> files should be converted to
              DOCX or PDF first.
            </p>

            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
              <input
                ref={fileInputRef}
                type="file"
                accept=".txt,.pdf,.docx,text/plain,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                className="sr-only"
                aria-label="Upload a TXT, PDF, or DOCX document"
                onChange={(e) => {
                  const chosen = e.target.files?.[0];
                  if (chosen) void handleSelectedFile(chosen, false);
                  e.target.value = '';
                }}
              />

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="min-h-[44px] inline-flex items-center gap-2 rounded-xl bg-[#0EA5E9] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#0284C7] transition-colors"
              >
                <Upload className="w-4 h-4" aria-hidden="true" />
                <span>Upload Document</span>
              </button>

              <button
                type="button"
                onClick={() => void handleLoadDemoSample('pdf')}
                className="min-h-[44px] inline-flex items-center gap-2 rounded-xl border border-[#FDE68A] bg-[#FFF8E5] px-4 py-2.5 text-sm font-semibold text-[#B45309] hover:bg-[#FEF3C7] transition-colors"
              >
                <FlaskConical className="w-4 h-4" aria-hidden="true" />
                <span>Try Demo PDF Sample</span>
              </button>
            </div>
          </div>
        </section>
      )}

      {/* Active Document Scanning & Protection Workspace */}
      {file && (
        <div className="space-y-5">
          {/* File Metadata & Status Strip */}
          <div className="rounded-2xl border border-[#DCE8F5] bg-white px-5 py-4 flex flex-wrap items-center justify-between gap-3 shadow-xs">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#EAF4FF] border border-[#BAE6FD] text-[#0284C7]">
                <FileText className="w-5 h-5" aria-hidden="true" />
              </div>
              <div>
                <p className="text-sm sm:text-base font-bold text-[#0F172A] break-all">
                  {file.name}
                </p>
                <p className="text-xs text-[#64748B] tabular-nums">
                  {parsedDoc ? parsedDoc.kind.toUpperCase() : 'Document'} · {formatBytes(file.size)}
                  {parsedDoc?.kind === 'pdf'
                    ? ` · ${parsedDoc.pages.length} page${parsedDoc.pages.length === 1 ? '' : 's'}${
                        parsedDoc.usedOcrFallback ? ' (OCR fallback active)' : ' (searchable text)'
                      }`
                    : ''}
                  {' · '}Original retained unmodified in memory
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <StatusBadge
                tone={
                  scanPhase === 'ready'
                    ? 'success'
                    : scanPhase === 'error'
                    ? 'caution'
                    : 'info'
                }
                label={
                  scanPhase === 'ready'
                    ? 'Scan Complete'
                    : scanPhase === 'error'
                    ? 'Parse Error'
                    : `Processing ${scanProgress}%`
                }
                icon={scanPhase === 'ready' ? 'check' : scanPhase === 'error' ? 'caution' : 'info'}
              />
            </div>
          </div>

          {scanPhase === 'scanning' && (
            <div className="rounded-2xl border border-[#BAE6FD] bg-white p-5 space-y-3 shadow-xs">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 font-semibold text-[#0F172A]">
                  <ScanSearch className="w-5 h-5 text-[#0284C7]" aria-hidden="true" />
                  <span>Scanning Document Locally</span>
                </div>
                <span className="font-mono-tabular text-sm font-semibold text-[#0284C7]">
                  {scanProgress}%
                </span>
              </div>
              <div className="h-2.5 w-full overflow-hidden rounded-full bg-[#EAF4FF]">
                <div
                  className="h-full rounded-full bg-[#0EA5E9] transition-all duration-200"
                  style={{ width: `${Math.max(8, scanProgress)}%` }}
                />
              </div>
              <p className="text-xs text-[#475569]">{scanStatusText}</p>
            </div>
          )}

          {parsedDoc && scanPhase === 'ready' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Left Column: Document Preview + Manual Selection Tools */}
              <section className="lg:col-span-7 rounded-2xl border border-[#DCE8F5] bg-white p-5 space-y-4 shadow-xs">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EAF4FF] pb-3">
                  <div>
                    <h2 className="text-base font-bold text-[#0F172A]">
                      Interactive Document Preview
                    </h2>
                    <p className="text-xs text-[#64748B]">
                      {protectionMode === 'highlight'
                        ? 'Previewing highlighted review copy (values remain readable)'
                        : 'Previewing permanent redaction (selected values covered / replaced)'}
                    </p>
                  </div>

                  {/* Preview sync badge */}
                  <StatusBadge
                    tone={protectionMode === 'redact' ? 'info' : 'warning'}
                    label={
                      protectionMode === 'redact'
                        ? 'Mode: Permanent Redact'
                        : 'Mode: Highlight Review'
                    }
                    icon="shield"
                  />
                </div>

                {/* Add Manual Sensitive Term Form */}
                <form
                  onSubmit={handleAddManualTerm}
                  className="rounded-xl border border-[#DCE8F5] bg-[#F8FBFF] p-3.5 space-y-2"
                >
                  <label
                    htmlFor="manual-doc-term-input"
                    className="block text-xs font-semibold text-[#0F172A]"
                  >
                    Manually Target Additional Text or Phrase (Names, Addresses, Roll Numbers)
                  </label>
                  <div className="flex flex-wrap gap-2">
                    <input
                      id="manual-doc-term-input"
                      type="text"
                      value={manualTermInput}
                      onChange={(e) => setManualTermInput(e.target.value)}
                      placeholder="Enter exact text from document to protect..."
                      className="flex-1 min-w-[200px] rounded-xl border border-[#CBD5E1] bg-white px-3 py-2 text-xs sm:text-sm text-[#0F172A] focus:border-[#0EA5E9] focus:outline-none"
                    />
                    <button
                      type="submit"
                      className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl bg-[#0D9488] px-3.5 py-2 text-xs sm:text-sm font-semibold text-white hover:bg-[#0F766E]"
                    >
                      <Plus className="w-4 h-4" aria-hidden="true" />
                      <span>Add Manual Term</span>
                    </button>
                  </div>
                  {manualTermError && (
                    <p className="text-xs text-[#DC2626] font-medium">{manualTermError}</p>
                  )}
                </form>

                {/* PDF Preview Mode vs TXT/DOCX Preview Mode */}
                {parsedDoc.kind === 'pdf' && activePdfPage && activePdfPage.imageDataUrl ? (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#DCE8F5] bg-[#F8FBFF] px-3.5 py-2.5">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setDrawMode((v) => !v)}
                          aria-pressed={drawMode}
                          className={`min-h-[38px] inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors ${
                            drawMode
                              ? 'bg-[#0D9488] text-white'
                              : 'border border-[#DCE8F5] bg-white text-[#0F172A] hover:bg-[#EAF4FF]'
                          }`}
                        >
                          <PenTool className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>
                            {drawMode ? 'Drawing PDF Box: ON' : 'Draw Manual PDF Redaction Box'}
                          </span>
                        </button>
                        {activePdfPage.usedOcrFallback && (
                          <StatusBadge tone="warning" label="OCR Fallback Page" icon="warning" />
                        )}
                      </div>

                      {parsedDoc.pages.length > 1 && (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={activePdfPageIndex === 0}
                            onClick={() => setActivePdfPageIndex((p) => Math.max(0, p - 1))}
                            className="rounded-lg border border-[#DCE8F5] bg-white px-2.5 py-1 text-xs font-semibold text-[#334155] disabled:opacity-40"
                          >
                            Prev
                          </button>
                          <span className="text-xs font-mono-tabular text-[#0F172A] px-1">
                            Page {activePdfPageIndex + 1} / {parsedDoc.pages.length}
                          </span>
                          <button
                            type="button"
                            disabled={activePdfPageIndex >= parsedDoc.pages.length - 1}
                            onClick={() =>
                              setActivePdfPageIndex((p) =>
                                Math.min(parsedDoc.pages.length - 1, p + 1)
                              )
                            }
                            className="rounded-lg border border-[#DCE8F5] bg-white px-2.5 py-1 text-xs font-semibold text-[#334155] disabled:opacity-40"
                          >
                            Next
                          </button>
                        </div>
                      )}
                    </div>

                    <div className="overflow-hidden rounded-xl border border-[#DCE8F5] bg-[#F8FAFC]">
                      <div
                        ref={pdfOverlayRef}
                        onPointerDown={handlePdfPointerDown}
                        onPointerMove={handlePdfPointerMove}
                        onPointerUp={handlePdfPointerUp}
                        data-testid="document-pdf-surface"
                        className={`relative select-none ${
                          drawMode ? 'cursor-crosshair touch-none' : ''
                        }`}
                      >
                        <img
                          src={activePdfPage.imageDataUrl}
                          alt={`PDF Page ${activePdfPageIndex + 1}`}
                          draggable={false}
                          className="block w-full h-auto"
                        />

                        {/* Finding overlays on current PDF page */}
                        {activeFindings
                          .filter((f) => f.pageIndex === activePdfPageIndex && f.bbox)
                          .map((f) => {
                            const bbox = f.bbox!;
                            const leftPct = (bbox.x / activePdfPage.width) * 100;
                            const topPct = (bbox.y / activePdfPage.height) * 100;
                            const widthPct = (bbox.width / activePdfPage.width) * 100;
                            const heightPct = (bbox.height / activePdfPage.height) * 100;

                            if (!f.selected && protectionMode === 'redact') return null;

                            return (
                              <button
                                key={f.id}
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (!drawMode) toggleFindingSelected(f.id);
                                }}
                                style={{
                                  left: `${leftPct}%`,
                                  top: `${topPct}%`,
                                  width: `${widthPct}%`,
                                  height: `${heightPct}%`,
                                }}
                                title={`${f.label} (${f.maskedValue})`}
                                className={`absolute transition-colors ${
                                  drawMode ? 'pointer-events-none' : ''
                                } ${
                                  protectionMode === 'redact' && f.selected
                                    ? 'bg-[#0F172A] border border-[#0F172A]'
                                    : f.selected
                                    ? 'border-2 border-[#D97706] bg-[#FEF08A]/55'
                                    : 'border border-dashed border-[#94A3B8] bg-slate-200/20'
                                }`}
                              />
                            );
                          })}

                        {/* Manual PDF boxes on current page */}
                        {activePageManualBoxes.map((box) => (
                          <div
                            key={box.id}
                            style={{
                              left: `${(box.bbox.x / activePdfPage.width) * 100}%`,
                              top: `${(box.bbox.y / activePdfPage.height) * 100}%`,
                              width: `${(box.bbox.width / activePdfPage.width) * 100}%`,
                              height: `${(box.bbox.height / activePdfPage.height) * 100}%`,
                            }}
                            className={`absolute pointer-events-none ${
                              protectionMode === 'redact'
                                ? 'bg-[#0F172A]'
                                : 'border-2 border-[#D97706] bg-[#FEF08A]/55'
                            }`}
                          />
                        ))}

                        {dragBox && (
                          <div
                            style={{
                              left: `${Math.min(dragBox.startX, dragBox.currentX) * 100}%`,
                              top: `${Math.min(dragBox.startY, dragBox.currentY) * 100}%`,
                              width: `${Math.abs(dragBox.currentX - dragBox.startX) * 100}%`,
                              height: `${Math.abs(dragBox.currentY - dragBox.startY) * 100}%`,
                            }}
                            className="absolute border-2 border-[#0D9488] bg-[#0D9488]/30 pointer-events-none"
                          />
                        )}
                      </div>
                    </div>
                  </div>
                ) : (
                  /* Structured TXT / DOCX Safe Preview */
                  <div className="rounded-xl border border-[#DCE8F5] bg-[#F8FAFC] p-4 sm:p-5 max-h-[540px] overflow-y-auto space-y-2.5 text-sm leading-relaxed text-[#0F172A]">
                    {parsedDoc.segments.length === 0 ? (
                      <p className="text-xs text-[#64748B]">
                        No readable text blocks extracted from this document.
                      </p>
                    ) : (
                      parsedDoc.segments.map((seg) => (
                        <p
                          key={seg.id}
                          className={
                            seg.kind === 'heading'
                              ? 'font-bold text-base text-[#0F172A] pt-1'
                              : seg.kind === 'table-row'
                              ? 'rounded-lg bg-white border border-[#DCE8F5] px-3 py-1.5 font-mono-tabular text-xs'
                              : 'whitespace-pre-wrap break-words text-[#1E293B]'
                          }
                        >
                          {renderSegmentWithInlineOverlay(seg.text, selectedTerms, protectionMode)}
                        </p>
                      ))
                    )}
                  </div>
                )}

                <div className="rounded-xl border border-[#BAE6FD] bg-[#E8FAFA] px-3.5 py-2.5 text-xs text-[#334155]">
                  <strong className="text-[#0F172A]">Temporary Preview vs. Protected Export:</strong>{' '}
                  {parsedDoc.kind === 'pdf'
                    ? 'Permanent Redact flattens each PDF page onto pixels with opaque dark blocks so underlying text cannot be copied or uncovered.'
                    : parsedDoc.kind === 'docx'
                    ? 'Permanent Redact rewrites Word OOXML text nodes directly (and automatically falls back to a flattened Protected PDF if any selected term cannot be verified in XML).'
                    : 'Permanent Redact replaces selected sensitive values with [REDACTED] in a brand-new TXT copy.'}
                </div>
              </section>

              {/* Right Column: Findings, Highlight vs Redact Choice, Export & Verification */}
              <section className="lg:col-span-5 space-y-5">
                {/* Detected Findings Card */}
                <div className="rounded-2xl border border-[#DCE8F5] bg-white p-5 space-y-4 shadow-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-base font-bold text-[#0F172A]">
                      Detected Sensitive Information
                    </h2>
                    <span className="text-xs font-semibold text-[#64748B] tabular-nums">
                      {activeFindings.length} item{activeFindings.length === 1 ? '' : 's'}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    {CATEGORY_ORDER.map((cat) => (
                      <div
                        key={cat}
                        className="rounded-xl border border-[#DCE8F5] bg-[#F8FBFF] px-3 py-2 flex items-center justify-between gap-2"
                      >
                        <span className="text-xs font-medium text-[#334155] truncate">
                          {PATTERN_CATEGORY_LABELS[cat]}
                        </span>
                        <span className="font-mono-tabular text-sm font-bold text-[#0F172A]">
                          {categoryCounts[cat]}
                        </span>
                      </div>
                    ))}
                  </div>

                  {activeFindings.length === 0 ? (
                    <div className="rounded-xl border border-[#DCE8F5] bg-[#F8FAFC] p-4 text-xs sm:text-sm text-[#475569]">
                      No automatic patterns matched. Add a manual phrase on the left (or draw a
                      manual PDF box) if this document contains custom private data.
                    </div>
                  ) : (
                    <ul className="space-y-2.5 max-h-[300px] overflow-y-auto pr-1">
                      {activeFindings.map((finding) => {
                        const isRevealed = Boolean(revealedIds[finding.id]);
                        return (
                          <li
                            key={finding.id}
                            className={`rounded-xl border p-3 transition-colors ${
                              finding.selected
                                ? 'border-[#BAE6FD] bg-[#F2F8FF]'
                                : 'border-[#DCE8F5] bg-white'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <label className="flex items-start gap-2.5 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={finding.selected}
                                  onChange={() => toggleFindingSelected(finding.id)}
                                  className="mt-1 h-4 w-4 rounded border-[#CBD5E1] text-[#0EA5E9]"
                                />
                                <div>
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="text-xs sm:text-sm font-semibold text-[#0F172A]">
                                      {finding.label}
                                    </span>
                                    {parsedDoc.kind === 'pdf' && (
                                      <span className="text-[11px] font-mono-tabular text-[#64748B]">
                                        (p.{finding.pageIndex + 1})
                                      </span>
                                    )}
                                  </div>
                                  <p className="mt-0.5 font-mono-tabular text-xs text-[#334155] break-all">
                                    {isRevealed ? finding.rawValue : finding.maskedValue}
                                  </p>
                                </div>
                              </label>

                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setRevealedIds((p) => ({
                                      ...p,
                                      [finding.id]: !p[finding.id],
                                    }))
                                  }
                                  aria-label={
                                    isRevealed
                                      ? `Hide ${finding.label} value`
                                      : `Reveal ${finding.label} value`
                                  }
                                  className="rounded-lg border border-[#DCE8F5] bg-white px-2 py-1 text-xs font-medium text-[#334155] hover:bg-[#EAF4FF] inline-flex items-center gap-1"
                                >
                                  {isRevealed ? (
                                    <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />
                                  ) : (
                                    <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                                  )}
                                  <span>{isRevealed ? 'Hide' : 'Reveal'}</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => dismissFinding(finding.id)}
                                  aria-label={`Dismiss ${finding.label}`}
                                  className="rounded-lg border border-[#DCE8F5] bg-white p-1.5 text-[#64748B] hover:bg-[#FFF1F0] hover:text-[#DC2626]"
                                >
                                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                                </button>
                              </div>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}

                  {activePageManualBoxes.length > 0 && (
                    <div className="border-t border-[#EAF4FF] pt-3 space-y-2">
                      <p className="text-xs font-bold text-[#0F766E]">
                        Manual PDF Boxes (Page {activePdfPageIndex + 1})
                      </p>
                      <ul className="space-y-1.5">
                        {activePageManualBoxes.map((b) => (
                          <li
                            key={b.id}
                            className="flex items-center justify-between rounded-lg border border-[#A7F3D0] bg-[#EAF8F0] px-2.5 py-1.5 text-xs"
                          >
                            <span className="font-medium text-[#0F766E] tabular-nums">
                              {b.label} ({b.bbox.width}×{b.bbox.height} px)
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                setManualPdfBoxes((prev) => ({
                                  ...prev,
                                  [activePdfPageIndex]: (prev[activePdfPageIndex] ?? []).filter(
                                    (item) => item.id !== b.id
                                  ),
                                }));
                                setOutputs(null);
                              }}
                              className="text-xs font-semibold text-[#DC2626] hover:underline"
                            >
                              Remove
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>

                {/* Action Choice & Generate Protected Document */}
                <div className="rounded-2xl border border-[#DCE8F5] bg-white p-5 space-y-4 shadow-xs">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-base font-bold text-[#0F172A]">Protection Action</h2>
                    <span className="text-xs font-semibold text-[#0F766E] tabular-nums">
                      {totalItemsQueued} item{totalItemsQueued === 1 ? '' : 's'} queued
                    </span>
                  </div>

                  {/* Two Clearly Differentiated Actions */}
                  <div className="grid grid-cols-1 gap-2.5" role="radiogroup" aria-label="Document protection action">
                    <button
                      type="button"
                      onClick={() => {
                        setProtectionMode('highlight');
                        setOutputs(null);
                      }}
                      className={`text-left rounded-xl border p-3.5 transition-colors ${
                        protectionMode === 'highlight'
                          ? 'border-[#F59E0B] bg-[#FFF8E5]'
                          : 'border-[#DCE8F5] bg-[#F8FBFF] hover:bg-[#EAF4FF]'
                      }`}
                    >
                      <div className="flex items-center gap-2 font-semibold text-sm text-[#0F172A]">
                        <Highlighter className="w-4 h-4 text-[#B45309]" aria-hidden="true" />
                        <span>Highlight Selected Information</span>
                      </div>
                      <p className="mt-1 text-xs text-[#475569]">
                        Creates a visual review copy marking sensitive items while keeping original
                        text readable. Does not remove private values.
                      </p>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setProtectionMode('redact');
                        setOutputs(null);
                      }}
                      className={`text-left rounded-xl border p-3.5 transition-colors ${
                        protectionMode === 'redact'
                          ? 'border-[#0EA5E9] bg-[#EAF4FF]'
                          : 'border-[#DCE8F5] bg-[#F8FBFF] hover:bg-[#EAF4FF]'
                      }`}
                    >
                      <div className="flex items-center gap-2 font-semibold text-sm text-[#0F172A]">
                        <ShieldCheck className="w-4 h-4 text-[#0284C7]" aria-hidden="true" />
                        <span>Permanently Redact Selected Information</span>
                      </div>
                      <p className="mt-1 text-xs text-[#475569]">
                        Irreversibly replaces or pixel-flattens selected information in a new
                        protected output so removed data cannot be uncovered.
                      </p>
                    </button>
                  </div>

                  <button
                    type="button"
                    disabled={totalItemsQueued === 0 || generating}
                    onClick={() => void handleGenerateProtectedDocument()}
                    className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-[#0EA5E9] px-5 py-3 text-sm font-bold tracking-wide text-white hover:bg-[#0284C7] disabled:bg-[#CBD5E1] disabled:text-[#475569] transition-colors"
                  >
                    <FileCheck2 className="w-4 h-4" aria-hidden="true" />
                    <span>
                      {generating
                        ? 'GENERATING PROTECTED DOCUMENT...'
                        : 'GENERATE PROTECTED DOCUMENT'}
                    </span>
                  </button>

                  {totalItemsQueued === 0 && (
                    <p className="text-xs text-[#64748B]">
                      Select at least one detected finding, add a manual sensitive phrase, or draw a
                      manual PDF box to enable export generation.
                    </p>
                  )}
                </div>

                {/* Output Downloads, Preview & Verification */}
                {outputs && (
                  <div className="rounded-2xl border border-[#A7F3D0] bg-white p-5 space-y-4 shadow-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <StatusBadge
                        tone={outputs.mode === 'redact' ? 'success' : 'warning'}
                        label={
                          outputs.mode === 'redact'
                            ? 'Protected Document Ready'
                            : 'Highlighted Copy Ready'
                        }
                        icon={outputs.mode === 'redact' ? 'check' : 'warning'}
                      />
                      <span className="text-xs text-[#64748B] font-mono-tabular">
                        {outputs.primaryFilename}
                      </span>
                    </div>

                    {outputs.usedPdfFallbackForDocx && outputs.fallbackReason && (
                      <div className="rounded-xl border border-[#FDE68A] bg-[#FFF8E5] p-3 text-xs text-[#92400E] flex items-start gap-2">
                        <Info className="w-4 h-4 shrink-0 mt-0.5 text-[#B45309]" aria-hidden="true" />
                        <span>
                          <strong>Protected PDF Fallback Used:</strong> {outputs.fallbackReason}
                        </span>
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <button
                        type="button"
                        onClick={() => {
                          const res = downloadFile(outputs.primaryBlob, outputs.primaryFilename, {
                            mimeType: outputs.primaryMimeType,
                          });
                          setLastDownload(res);
                        }}
                        className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-[#0D9488] px-4 py-2.5 text-xs sm:text-sm font-semibold text-white hover:bg-[#0F766E]"
                      >
                        <Download className="w-4 h-4 shrink-0" aria-hidden="true" />
                        <span>Download Protected Document</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          const res = downloadFile(
                            outputs.highlightedCopyBlob,
                            outputs.highlightedCopyFilename,
                            { mimeType: outputs.highlightedCopyMimeType }
                          );
                          setLastDownload(res);
                        }}
                        className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-[#FDE68A] bg-[#FFF8E5] px-4 py-2.5 text-xs sm:text-sm font-semibold text-[#B45309] hover:bg-[#FEF3C7]"
                      >
                        <Highlighter className="w-4 h-4 shrink-0" aria-hidden="true" />
                        <span>Download Highlighted Copy</span>
                      </button>
                    </div>

                    <DownloadStatusBanner result={lastDownload} />

                    <button
                      type="button"
                      onClick={() => setReviewOpen((v) => !v)}
                      className="w-full min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#DCE8F5] bg-[#F8FBFF] px-3.5 py-2 text-xs font-semibold text-[#0284C7] hover:bg-[#EAF4FF]"
                    >
                      <Eye className="w-4 h-4" aria-hidden="true" />
                      <span>
                        {reviewOpen
                          ? 'Hide Protected Document Preview'
                          : 'Review Protected Document'}
                      </span>
                    </button>

                    {reviewOpen && (
                      <div className="rounded-xl border border-[#DCE8F5] bg-[#F8FAFC] p-3.5 space-y-3 max-h-72 overflow-y-auto">
                        {outputs.previewPageUrls.length > 0 ? (
                          <div className="space-y-3">
                            {outputs.previewPageUrls.map((url, idx) => (
                              <img
                                key={idx}
                                src={url}
                                alt={`Protected page preview ${idx + 1}`}
                                className="w-full rounded-lg border border-[#DCE8F5] bg-white"
                              />
                            ))}
                          </div>
                        ) : (
                          <pre className="whitespace-pre-wrap break-words font-mono-tabular text-xs text-[#0F172A]">
                            {outputs.previewText}
                          </pre>
                        )}
                      </div>
                    )}

                    {/* Verification Result */}
                    <div
                      className={`rounded-xl border p-3.5 space-y-1.5 ${
                        outputs.mode === 'redact' && outputs.verification.remainingMatchCount === 0
                          ? 'border-[#A7F3D0] bg-[#EAF8F0]'
                          : outputs.verification.remainingMatchCount > 0
                          ? 'border-[#FDE68A] bg-[#FFF8E5]'
                          : 'border-[#DCE8F5] bg-[#F8FAFC]'
                      }`}
                    >
                      <div className="flex items-center gap-2 text-sm font-semibold text-[#0F172A]">
                        {outputs.mode === 'redact' &&
                        outputs.verification.remainingMatchCount === 0 ? (
                          <ShieldCheck className="w-4 h-4 text-[#0F766E] shrink-0" aria-hidden="true" />
                        ) : (
                          <ShieldAlert className="w-4 h-4 text-[#B45309] shrink-0" aria-hidden="true" />
                        )}
                        <span>Post-Export Document Verification</span>
                      </div>
                      <p className="text-xs sm:text-sm font-medium text-[#0F172A]">
                        {outputs.verification.summaryText}
                      </p>
                      <p className="text-xs text-[#475569]">{outputs.verification.disclaimer}</p>
                    </div>

                    <button
                      type="button"
                      onClick={handleLogToReportCenter}
                      className={`w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition-colors ${
                        reportLogged
                          ? 'border border-[#A7F3D0] bg-[#EAF8F0] text-[#0F766E]'
                          : 'bg-[#0EA5E9] text-white hover:bg-[#0284C7]'
                      }`}
                    >
                      <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                      <span>
                        {reportLogged
                          ? 'Logged to Report Center (Click to Log Update)'
                          : 'Add to Report Center'}
                      </span>
                    </button>
                  </div>
                )}
              </section>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
