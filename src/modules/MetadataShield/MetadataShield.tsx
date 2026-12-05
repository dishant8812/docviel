import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createWorker, type Worker as TesseractWorker } from 'tesseract.js';
import {
  AlertTriangle,
  ArrowRight,
  Camera,
  CheckCircle2,
  Clock,
  Download,
  Eye,
  EyeOff,
  FlaskConical,
  Highlighter,
  Image as ImageIcon,
  Info,
  Layers,
  MapPin,
  PenTool,
  RotateCcw,
  ScanSearch,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  Wand2,
} from 'lucide-react';
import { useSession } from '../../context/SessionContext';
import { StepIndicator } from '../../components/common/StepIndicator';
import { StatusBadge } from '../../components/common/StatusBadge';
import { ConfirmDialog } from '../../components/common/ConfirmDialog';
import type {
  AiDerivativeResult,
  AiEditTreatment,
  BoundingBox,
  DetectedFinding,
  DocumentVerificationResult,
  ManualRedactionBox,
  MetadataInspectionResult,
  PatternCategory,
  PhotoProtectionStyle,
  WorkflowStep,
} from '../../types/docveil';
import { decodeImageFromBlob, formatBytes, validateImageFile } from '../../utils/fileValidation';
import {
  cleanImageViaCanvas,
  inspectPhotoMetadata,
} from '../../utils/metadataCleaner';
import {
  detectPatternsInOcrLines,
  extractOcrLinesFromTesseractData,
  PATTERN_CATEGORY_LABELS,
} from '../../utils/patternDetection';
import { applyCanvasRedactions } from '../../utils/canvasRedaction';
import { generateSyntheticExifPhotoFile } from '../../utils/syntheticDemo';
import { blobToBase64 } from '../../utils/reportExporter';
import { DownloadStatusBanner } from '../../components/common/DownloadStatusBanner';
import { downloadFile, type DownloadResult } from '../../utils/download';

type ScanPhase = 'idle' | 'loading-worker' | 'scanning' | 'ready' | 'ocr-error';

const CATEGORY_ORDER: PatternCategory[] = ['email', 'mobile', 'pan', 'twelve-digit'];

export const MetadataShield: React.FC = () => {
  const {
    addReportEntry,
    demoMode,
    isOnline,
    registerCleanup,
    sessionEpoch,
    setActiveModule,
    unregisterCleanup,
  } = useSession();

  const [file, setFile] = useState<File | null>(null);
  const [isDemoSample, setIsDemoSample] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [imageEl, setImageEl] = useState<HTMLImageElement | null>(null);
  const [imageDims, setImageDims] = useState<{ width: number; height: number } | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [redirectToDocuments, setRedirectToDocuments] = useState(false);

  // EXIF & Metadata state
  const [parsingMetadata, setParsingMetadata] = useState(false);
  const [inspection, setInspection] = useState<MetadataInspectionResult | null>(null);
  const [revealGps, setRevealGps] = useState(false);
  const [cleaningPng, setCleaningPng] = useState(false);
  const [cleanedBlob, setCleanedBlob] = useState<Blob | null>(null);
  const [cleanedJpgBlob, setCleanedJpgBlob] = useState<Blob | null>(null);
  const [cleanedUrl, setCleanedUrl] = useState<string | null>(null);
  const [afterMetadataCheck, setAfterMetadataCheck] = useState<MetadataInspectionResult | null>(
    null
  );

  // OCR & Pixel Protection state
  const [ocrPhase, setOcrPhase] = useState<ScanPhase>('idle');
  const [ocrProgress, setOcrProgress] = useState<number>(0);
  const [ocrStatusText, setOcrStatusText] = useState<string>('');
  const [ocrErrorMessage, setOcrErrorMessage] = useState<string | null>(null);
  const [ocrWordCount, setOcrWordCount] = useState<number>(0);
  const [findings, setFindings] = useState<DetectedFinding[]>([]);
  const [revealedIds, setRevealedIds] = useState<Record<string, boolean>>({});
  const [manualBoxes, setManualBoxes] = useState<ManualRedactionBox[]>([]);
  const [drawMode, setDrawMode] = useState<boolean>(false);
  const [previewMode, setPreviewMode] = useState<'highlights' | 'protected'>('highlights');
  const [protectionStyle, setProtectionStyle] = useState<PhotoProtectionStyle>('opaque');
  const [dragBox, setDragBox] = useState<{
    startX: number;
    startY: number;
    currentX: number;
    currentY: number;
  } | null>(null);

  const [exportingProtected, setExportingProtected] = useState(false);
  const [protectedBlob, setProtectedBlob] = useState<Blob | null>(null);
  const [protectedJpgBlob, setProtectedJpgBlob] = useState<Blob | null>(null);
  const [protectedUrl, setProtectedUrl] = useState<string | null>(null);
  const [highlightedCopyBlob, setHighlightedCopyBlob] = useState<Blob | null>(null);
  const [lastDownload, setLastDownload] = useState<DownloadResult | null>(null);
  const [verifyingProtected, setVerifyingProtected] = useState(false);
  const [ocrVerificationResult, setOcrVerificationResult] =
    useState<DocumentVerificationResult | null>(null);
  const [protectedMetaCheck, setProtectedMetaCheck] = useState<MetadataInspectionResult | null>(
    null
  );

  // Gemini AI Image Editing state
  const [aiTreatment, setAiTreatment] = useState<AiEditTreatment>('seamless-conceal');
  const [aiConsentOpen, setAiConsentOpen] = useState(false);
  const [aiGenerating, setAiGenerating] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiResult, setAiResult] = useState<AiDerivativeResult | null>(null);

  const [comparisonTab, setComparisonTab] = useState<
    'original' | 'local-protected' | 'clean-png' | 'ai-edited'
  >('original');
  const [reportLogged, setReportLogged] = useState(false);
  const [isDraggingFile, setIsDraggingFile] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const workerRef = useRef<TesseractWorker | null>(null);

  const previewUrlRef = useRef<string | null>(null);
  const cleanedUrlRef = useRef<string | null>(null);
  const protectedUrlRef = useRef<string | null>(null);
  const aiUrlRef = useRef<string | null>(null);

  previewUrlRef.current = previewUrl;
  cleanedUrlRef.current = cleanedUrl;
  protectedUrlRef.current = protectedUrl;
  aiUrlRef.current = aiResult?.imageUrl ?? null;

  const terminateWorker = useCallback(async () => {
    if (workerRef.current) {
      const w = workerRef.current;
      workerRef.current = null;
      try {
        await w.terminate();
      } catch {
        // Ignore worker termination cleanup error
      }
    }
  }, []);

  const resetWorkspace = useCallback(() => {
    void terminateWorker();
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    if (cleanedUrlRef.current) URL.revokeObjectURL(cleanedUrlRef.current);
    if (protectedUrlRef.current) URL.revokeObjectURL(protectedUrlRef.current);
    if (aiUrlRef.current) URL.revokeObjectURL(aiUrlRef.current);

    setFile(null);
    setIsDemoSample(false);
    setPreviewUrl(null);
    setImageEl(null);
    setImageDims(null);
    setValidationError(null);
    setRedirectToDocuments(false);

    setParsingMetadata(false);
    setInspection(null);
    setRevealGps(false);
    setCleaningPng(false);
    setCleanedBlob(null);
    setCleanedJpgBlob(null);
    setCleanedUrl(null);
    setAfterMetadataCheck(null);

    setOcrPhase('idle');
    setOcrProgress(0);
    setOcrStatusText('');
    setOcrErrorMessage(null);
    setOcrWordCount(0);
    setFindings([]);
    setRevealedIds({});
    setManualBoxes([]);
    setDrawMode(false);
    setPreviewMode('highlights');
    setProtectionStyle('opaque');
    setDragBox(null);

    setExportingProtected(false);
    setProtectedBlob(null);
    setProtectedJpgBlob(null);
    setProtectedUrl(null);
    setHighlightedCopyBlob(null);
    setLastDownload(null);
    setVerifyingProtected(false);
    setOcrVerificationResult(null);
    setProtectedMetaCheck(null);

    setAiConsentOpen(false);
    setAiGenerating(false);
    setAiError(null);
    setAiResult(null);

    setComparisonTab('original');
    setReportLogged(false);
  }, [terminateWorker]);

  useEffect(() => {
    registerCleanup('metadata-shield', resetWorkspace);
    return () => {
      unregisterCleanup('metadata-shield');
      void terminateWorker();
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
      if (cleanedUrlRef.current) URL.revokeObjectURL(cleanedUrlRef.current);
      if (protectedUrlRef.current) URL.revokeObjectURL(protectedUrlRef.current);
      if (aiUrlRef.current) URL.revokeObjectURL(aiUrlRef.current);
    };
  }, [registerCleanup, unregisterCleanup, resetWorkspace, terminateWorker]);

  useEffect(() => {
    if (sessionEpoch > 0) {
      resetWorkspace();
    }
  }, [sessionEpoch, resetWorkspace]);

  const runLocalOcr = useCallback(
    async (sourceBlob: Blob, dims: { width: number; height: number }) => {
      setOcrPhase('loading-worker');
      setOcrProgress(0);
      setOcrStatusText('Initializing local Tesseract.js OCR worker...');
      setOcrErrorMessage(null);

      await terminateWorker();

      let worker: TesseractWorker | null = null;
      try {
        worker = await createWorker('eng', 1, {
          logger: (m) => {
            if (m.status === 'recognizing text') {
              setOcrPhase('scanning');
              setOcrStatusText('Scanning photo locally for sensitive text regions...');
              setOcrProgress(Math.round((m.progress || 0) * 100));
            } else if (m.status) {
              setOcrStatusText(`Preparing OCR engine (${m.status})...`);
              if (typeof m.progress === 'number') {
                setOcrProgress(Math.round(m.progress * 100));
              }
            }
          },
        });
        workerRef.current = worker;

        setOcrPhase('scanning');
        const result = await worker.recognize(sourceBlob, {}, { text: true, blocks: true });
        const lines = extractOcrLinesFromTesseractData(result.data);
        const totalWords = lines.reduce((sum, l) => sum + (l.words?.length || 0), 0);
        setOcrWordCount(totalWords);

        const detected = detectPatternsInOcrLines(lines, dims);
        setFindings(detected);
        setOcrPhase('ready');
        setOcrProgress(100);
        setOcrStatusText('Local image OCR inspection complete.');
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : 'Unable to run local OCR in this browser session.';
        setOcrPhase('ocr-error');
        setOcrErrorMessage(
          !navigator.onLine
            ? 'Offline before OCR language data cached. Automated OCR is unavailable, so Manual Protection Box mode is active below.'
            : `Local OCR could not complete (${msg}). You can still draw Manual Protection Boxes directly on the image.`
        );
        setDrawMode(true);
      } finally {
        await terminateWorker();
      }
    },
    [terminateWorker]
  );

  const handleSelectedFile = useCallback(
    async (incoming: File, demoFlag = false) => {
      resetWorkspace();
      const validation = validateImageFile(incoming, {
        maxSizeMb: 20,
        moduleName: 'Metadata Shield',
      });
      if (!validation.valid) {
        setValidationError(validation.error ?? 'Invalid image file.');
        const lower = incoming.name.toLowerCase();
        setRedirectToDocuments(
          lower.endsWith('.pdf') || lower.endsWith('.docx') || lower.endsWith('.txt')
        );
        return;
      }

      setParsingMetadata(true);
      try {
        const decoded = await decodeImageFromBlob(incoming);
        setFile(incoming);
        setIsDemoSample(demoFlag);
        setPreviewUrl(decoded.objectUrl);
        setImageEl(decoded.image);
        setImageDims({ width: decoded.width, height: decoded.height });

        const result = await inspectPhotoMetadata(incoming);
        setInspection(result);
        setParsingMetadata(false);

        await runLocalOcr(incoming, { width: decoded.width, height: decoded.height });
      } catch (err) {
        setParsingMetadata(false);
        setValidationError(
          err instanceof Error ? err.message : 'Could not inspect the selected image.'
        );
      }
    },
    [resetWorkspace, runLocalOcr]
  );

  const handleLoadDemoPhoto = async () => {
    setValidationError(null);
    setRedirectToDocuments(false);
    try {
      const sampleFile = await generateSyntheticExifPhotoFile();
      await handleSelectedFile(sampleFile, true);
    } catch (err) {
      setValidationError(
        err instanceof Error ? err.message : 'Could not generate synthetic EXIF demo photo.'
      );
    }
  };

  const activeFindings = useMemo(() => findings.filter((f) => !f.dismissed), [findings]);
  const selectedFindings = useMemo(
    () => activeFindings.filter((f) => f.selected),
    [activeFindings]
  );

  const categoryCounts = useMemo(() => {
    const counts: Record<PatternCategory, number> = {
      email: 0,
      mobile: 0,
      pan: 0,
      'twelve-digit': 0,
    };
    for (const f of activeFindings) {
      counts[f.category] += 1;
    }
    return counts;
  }, [activeFindings]);

  const totalBoxesToProtect = selectedFindings.length + manualBoxes.length;

  const toggleFindingSelected = (id: string) => {
    setFindings((prev) => prev.map((f) => (f.id === id ? { ...f, selected: !f.selected } : f)));
    setProtectedBlob(null);
    setOcrVerificationResult(null);
    setReportLogged(false);
  };

  const dismissFinding = (id: string) => {
    setFindings((prev) =>
      prev.map((f) => (f.id === id ? { ...f, dismissed: true, selected: false } : f))
    );
    setProtectedBlob(null);
    setOcrVerificationResult(null);
    setReportLogged(false);
  };

  const getRelativePointerCoords = (clientX: number, clientY: number) => {
    if (!overlayRef.current) return null;
    const rect = overlayRef.current.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return {
      xPct: Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)),
      yPct: Math.max(0, Math.min(1, (clientY - rect.top) / rect.height)),
    };
  };

  const handleOverlayPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!drawMode || !imageDims || comparisonTab !== 'original') return;
    const pt = getRelativePointerCoords(e.clientX, e.clientY);
    if (!pt) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic pointer limitation
    }
    setDragBox({ startX: pt.xPct, startY: pt.yPct, currentX: pt.xPct, currentY: pt.yPct });
  };

  const handleOverlayPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!drawMode || !dragBox) return;
    const pt = getRelativePointerCoords(e.clientX, e.clientY);
    if (!pt) return;
    setDragBox((prev) => (prev ? { ...prev, currentX: pt.xPct, currentY: pt.yPct } : null));
  };

  const handleOverlayPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!drawMode || !dragBox || !imageDims) {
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

    const newBox: BoundingBox = {
      x: Math.round(minX * imageDims.width),
      y: Math.round(minY * imageDims.height),
      width: Math.round(widthPct * imageDims.width),
      height: Math.round(heightPct * imageDims.height),
    };

    setManualBoxes((prev) => [
      ...prev,
      {
        id: `manual-img-${Date.now().toString(36)}-${prev.length + 1}`,
        label: `Manual region #${prev.length + 1}`,
        bbox: newBox,
      },
    ]);
    setProtectedBlob(null);
    setOcrVerificationResult(null);
    setReportLogged(false);
  };

  const runPostProtectionOcrCheck = useCallback(
    async (
      exportedBlob: Blob,
      dims: { width: number; height: number },
      checkedCount: number
    ): Promise<DocumentVerificationResult> => {
      let verifyWorker: TesseractWorker | null = null;
      try {
        verifyWorker = await createWorker('eng', 1);
        const res = await verifyWorker.recognize(exportedBlob, {}, { text: true, blocks: true });
        const lines = extractOcrLinesFromTesseractData(res.data);
        const remaining = detectPatternsInOcrLines(lines, dims);

        const remainingByCategory: Record<PatternCategory, number> = {
          email: 0,
          mobile: 0,
          pan: 0,
          'twelve-digit': 0,
        };
        for (const r of remaining) {
          remainingByCategory[r.category] += 1;
        }

        const summaryText =
          remaining.length === 0
            ? `0 of ${checkedCount} selected/detected pattern(s) remained OCR-readable on re-scan.`
            : `${remaining.length} supported pattern(s) still detected on re-scan — switch to Solid Opaque Cover or widen protection boxes and re-export.`;

        return {
          scannedAt: new Date().toISOString(),
          checkedCount,
          remainingMatchCount: remaining.length,
          remainingByCategory,
          summaryText,
          disclaimer:
            'Verification re-runs local OCR and exifr metadata parsing on the exported PNG. Supported patterns/EXIF only — visually review faces, signatures, and background details before sharing.',
        };
      } catch {
        return {
          scannedAt: new Date().toISOString(),
          checkedCount,
          remainingMatchCount: -1,
          remainingByCategory: { email: 0, mobile: 0, pan: 0, 'twelve-digit': 0 },
          summaryText:
            'Automated OCR re-scan could not run in this browser state. Visually inspect your exported PNG before sharing.',
          disclaimer:
            'Verification re-runs local OCR and exifr metadata parsing on the exported PNG. Visually review before sharing.',
        };
      } finally {
        if (verifyWorker) {
          try {
            await verifyWorker.terminate();
          } catch {
            // Ignore cleanup errors
          }
        }
      }
    },
    []
  );

  // Clean Metadata Only (Canvas PNG + JPG)
  const handleExportCleanImage = async (targetFormat: 'png' | 'jpg' = 'png') => {
    if (!imageEl || !file) return;
    setCleaningPng(true);
    setReportLogged(false);
    setValidationError(null);
    try {
      const [cleanPngBlob, cleanJpgBlob] = await Promise.all([
        cleanImageViaCanvas(imageEl, 'image/png'),
        cleanImageViaCanvas(imageEl, 'image/jpeg', 0.94),
      ]);
      if (cleanedUrl) URL.revokeObjectURL(cleanedUrl);
      const url = URL.createObjectURL(cleanPngBlob);
      setCleanedBlob(cleanPngBlob);
      setCleanedJpgBlob(cleanJpgBlob);
      setCleanedUrl(url);

      const baseName = file.name.replace(/\.[^.]+$/, '') || 'photo';
      const chosenBlob = targetFormat === 'jpg' ? cleanJpgBlob : cleanPngBlob;
      const chosenName = `docveil-clean-${baseName}.${targetFormat}`;
      const dlRes = downloadFile(chosenBlob, chosenName, {
        mimeType: targetFormat === 'jpg' ? 'image/jpeg' : 'image/png',
      });
      setLastDownload(dlRes);

      const recheck = await inspectPhotoMetadata(chosenBlob);
      setAfterMetadataCheck(recheck);
    } catch (err) {
      setValidationError(
        err instanceof Error ? err.message : 'Failed to create metadata-clean image copy.'
      );
    } finally {
      setCleaningPng(false);
    }
  };

  // Export Locally Protected PNG & JPG (Pixel Redact / Blur / Pixelate + Metadata Stripped)
  const handleExportProtectedImage = async () => {
    if (!imageEl || !imageDims || !file || totalBoxesToProtect === 0) return;
    setExportingProtected(true);
    setVerifyingProtected(true);
    setOcrVerificationResult(null);
    setReportLogged(false);
    setValidationError(null);

    try {
      const allBoxes: BoundingBox[] = [
        ...selectedFindings.map((f) => f.bbox),
        ...manualBoxes.map((m) => m.bbox),
      ];

      const [protBlob, protJpg, hiBlob] = await Promise.all([
        applyCanvasRedactions(imageEl, allBoxes, 'image/png', protectionStyle),
        applyCanvasRedactions(imageEl, allBoxes, 'image/jpeg', protectionStyle),
        applyCanvasRedactions(imageEl, allBoxes, 'image/png', 'highlight'),
      ]);

      if (protectedUrl) URL.revokeObjectURL(protectedUrl);
      const url = URL.createObjectURL(protBlob);
      setProtectedBlob(protBlob);
      setProtectedJpgBlob(protJpg);
      setProtectedUrl(url);
      setHighlightedCopyBlob(hiBlob);
      setComparisonTab('local-protected');

      const baseName = file.name.replace(/\.[^.]+$/, '') || 'photo';
      const dlRes = downloadFile(protBlob, `docveil-protected-${baseName}.png`, {
        mimeType: 'image/png',
      });
      setLastDownload(dlRes);

      const [metaRecheck, ocrRecheck] = await Promise.all([
        inspectPhotoMetadata(protBlob),
        ocrPhase !== 'ocr-error'
          ? runPostProtectionOcrCheck(protBlob, imageDims, selectedFindings.length)
          : Promise.resolve<DocumentVerificationResult>({
              scannedAt: new Date().toISOString(),
              checkedCount: selectedFindings.length,
              remainingMatchCount: -1,
              remainingByCategory: { email: 0, mobile: 0, pan: 0, 'twelve-digit': 0 },
              summaryText:
                'Local pixel protection exported (metadata stripped via Canvas), but automated OCR re-scan is unavailable while OCR engine is offline.',
              disclaimer:
                'Visually verify your exported image before sharing.',
            }),
      ]);

      setProtectedMetaCheck(metaRecheck);
      setOcrVerificationResult(ocrRecheck);
    } catch (err) {
      setValidationError(
        err instanceof Error ? err.message : 'Failed to export locally protected image.'
      );
    } finally {
      setExportingProtected(false);
      setVerifyingProtected(false);
    }
  };

  // Gemini AI Image Editing: Local Canvas Opaque Redaction FIRST -> Explicit Consent -> Server API -> Clean PNG + Re-checks
  const handleExecuteGeminiEdit = async () => {
    if (!imageEl || !imageDims || !file) return;
    setAiConsentOpen(false);
    setAiGenerating(true);
    setAiError(null);
    setReportLogged(false);

    try {
      // Mandatory step: Apply local opaque Canvas pixel redaction BEFORE sending anything to Gemini
      const allBoxes: BoundingBox[] = [
        ...selectedFindings.map((f) => f.bbox),
        ...manualBoxes.map((m) => m.bbox),
      ];
      const preRedactedBlob = await applyCanvasRedactions(
        imageEl,
        allBoxes,
        'image/png',
        'opaque'
      );

      // Update local protected state cleanly too so user always has the local copy
      if (protectedUrl) URL.revokeObjectURL(protectedUrl);
      const localProtUrl = URL.createObjectURL(preRedactedBlob);
      setProtectedBlob(preRedactedBlob);
      setProtectedUrl(localProtUrl);

      const imageBase64 = await blobToBase64(preRedactedBlob);

      const response = await fetch('/api/gemini/edit-image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64,
          mimeType: 'image/png',
          treatment: aiTreatment,
          protectedCount: allBoxes.length,
        }),
      });

      const payload = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        model?: string;
        imageBase64?: string;
        mimeType?: string;
        textNote?: string | null;
        code?: string;
        message?: string;
      };

      if (!response.ok || !payload.ok || !payload.imageBase64) {
        throw new Error(
          payload.message || `AI image editing failed (HTTP ${response.status}).`
        );
      }

      // Decode returned AI image -> strip metadata via Canvas PNG -> run local OCR & metadata checks
      const rawBin = Uint8Array.from(atob(payload.imageBase64), (c) => c.charCodeAt(0));
      const rawAiBlob = new Blob([rawBin.slice()], {
        type: payload.mimeType || 'image/png',
      });
      const decodedAi = await decodeImageFromBlob(rawAiBlob);
      let cleanAiBlob: Blob;
      try {
        cleanAiBlob = await cleanImageViaCanvas(decodedAi.image, 'image/png');
      } finally {
        URL.revokeObjectURL(decodedAi.objectUrl);
      }

      const [aiMetaCheck, aiOcrCheck] = await Promise.all([
        inspectPhotoMetadata(cleanAiBlob),
        ocrPhase !== 'ocr-error'
          ? runPostProtectionOcrCheck(
              cleanAiBlob,
              { width: decodedAi.width, height: decodedAi.height },
              selectedFindings.length
            )
          : Promise.resolve<DocumentVerificationResult | null>(null),
      ]);

      if (aiUrlRef.current) URL.revokeObjectURL(aiUrlRef.current);
      const cleanAiUrl = URL.createObjectURL(cleanAiBlob);

      setAiResult({
        imageUrl: cleanAiUrl,
        cleanPngBlob: cleanAiBlob,
        model: payload.model || 'gemini-3.1-flash-lite-image',
        textNote: payload.textNote ?? null,
        ocrPatternRemainingCount: aiOcrCheck ? aiOcrCheck.remainingMatchCount : -1,
        metadataFieldCountAfterStrip: aiMetaCheck.totalFieldsFound,
        createdAt: new Date().toISOString(),
      });
      setComparisonTab('ai-edited');
    } catch (err) {
      setAiError(
        err instanceof Error
          ? err.message
          : 'AI image generation failed. Your local Canvas-protected copy remains ready below.'
      );
    } finally {
      setAiGenerating(false);
    }
  };

  const handleLogToReportCenter = () => {
    if (!file || !inspection) return;

    const signals = [
      ...inspection.groups.filter((g) => g.status === 'Found').map((g) => g.title),
      ...Array.from(new Set(activeFindings.map((f) => f.label))),
    ];
    if (manualBoxes.length > 0) {
      signals.push(`Manual photo protection box (${manualBoxes.length})`);
    }

    const findingDetails = [
      ...inspection.groups.flatMap((g) =>
        g.fields.map((f) => ({
          label: f.label,
          maskedValue: f.maskedValue ?? f.value,
          rawValue: f.value,
        }))
      ),
      ...activeFindings.map((f) => ({
        label: f.label,
        maskedValue: f.maskedValue,
        rawValue: f.rawValue,
      })),
    ];

    const statuses: Array<
      'detected' | 'user-confirmed' | 'protected' | 'verified-after-export' | 'not-verified-unavailable'
    > = [];
    if (inspection.totalFieldsFound > 0 || activeFindings.length > 0) statuses.push('detected');
    if (cleanedBlob || protectedBlob || aiResult) {
      statuses.push('user-confirmed');
      statuses.push('protected');
    }
    const metaCleanConfirmed =
      (afterMetadataCheck && afterMetadataCheck.totalFieldsFound === 0) ||
      (protectedMetaCheck && protectedMetaCheck.totalFieldsFound === 0);
    const ocrCleanConfirmed =
      !ocrVerificationResult || ocrVerificationResult.remainingMatchCount === 0;

    if ((cleanedBlob || protectedBlob) && metaCleanConfirmed && ocrCleanConfirmed) {
      statuses.push('verified-after-export');
    } else if (cleanedBlob || protectedBlob) {
      statuses.push('not-verified-unavailable');
    }

    const actions: string[] = [
      `Parsed photo metadata locally (${inspection.totalFieldsFound} field(s))`,
      `Ran local OCR scan (${ocrWordCount} tokens, ${activeFindings.length} pattern(s))`,
    ];
    if (cleanedBlob) actions.push('Exported metadata-clean PNG via Canvas');
    if (protectedBlob) {
      actions.push(
        `Applied local ${protectionStyle} protection across ${totalBoxesToProtect} region(s) & stripped EXIF`
      );
    }
    if (aiResult) {
      actions.push(
        `Generated AI-edited derivative via Gemini (${aiResult.model}) from pre-redacted image & stripped EXIF via Canvas`
      );
    }

    const verificationSummaryParts: string[] = [];
    if (afterMetadataCheck) {
      verificationSummaryParts.push(
        `Clean PNG metadata re-check: ${afterMetadataCheck.totalFieldsFound} supported EXIF field(s).`
      );
    }
    if (protectedMetaCheck && ocrVerificationResult) {
      verificationSummaryParts.push(
        `Protected PNG: ${protectedMetaCheck.totalFieldsFound} EXIF field(s), ${ocrVerificationResult.summaryText}`
      );
    }
    if (aiResult) {
      verificationSummaryParts.push(
        `AI derivative: ${aiResult.metadataFieldCountAfterStrip} EXIF field(s), ${
          aiResult.ocrPatternRemainingCount >= 0
            ? `${aiResult.ocrPatternRemainingCount} OCR pattern(s) detected`
            : 'OCR re-check skipped'
        }.`
      );
    }

    addReportEntry({
      module: 'metadata-shield',
      moduleTitle: 'Metadata Shield',
      sourceLabel: file.name,
      isDemoData: isDemoSample,
      detectedCategoriesOrSignals:
        signals.length > 0 ? signals : ['No EXIF tags or OCR patterns detected'],
      findingDetails,
      actionsTaken: actions,
      statuses,
      verificationOutcome:
        verificationSummaryParts.length > 0
          ? verificationSummaryParts.join(' ')
          : 'Inspected without exporting a protected or cleaned derivative yet.',
      unresolvedLimitations: [
        'EXIF verification confirms supported tags (EXIF, GPS, TIFF) are absent from exported Canvas PNGs.',
        'OCR checks supported text patterns only; faces, objects, handwriting, and signatures require manual boxes.',
        ...(aiResult
          ? ['AI-edited image was generated externally from the pre-redacted derivative and may subtly alter non-protected pixels. Visually inspect before sharing.']
          : []),
      ],
      counts: {
        detected: inspection.totalFieldsFound + activeFindings.length,
        protected:
          (cleanedBlob || protectedBlob ? inspection.totalFieldsFound : 0) +
          (protectedBlob ? totalBoxesToProtect : 0),
        verified: statuses.includes('verified-after-export') ? 1 : 0,
      },
    });
    setReportLogged(true);
  };

  const renderGroupIcon = (id: 'gps' | 'device' | 'datetime' | 'other') => {
    switch (id) {
      case 'gps':
        return <MapPin className="w-4 h-4 text-[#DC2626]" aria-hidden="true" />;
      case 'device':
        return <Camera className="w-4 h-4 text-[#0284C7]" aria-hidden="true" />;
      case 'datetime':
        return <Clock className="w-4 h-4 text-[#B45309]" aria-hidden="true" />;
      default:
        return <Sparkles className="w-4 h-4 text-[#0F766E]" aria-hidden="true" />;
    }
  };

  const currentStep: WorkflowStep = reportLogged
    ? 'report'
    : afterMetadataCheck || ocrVerificationResult || aiResult
    ? 'verify'
    : cleanedBlob || protectedBlob
    ? 'protect'
    : inspection && (ocrPhase === 'ready' || ocrPhase === 'ocr-error')
    ? 'review'
    : parsingMetadata || ocrPhase === 'loading-worker' || ocrPhase === 'scanning'
    ? 'scan'
    : 'select';

  const activePreviewImageUrl =
    comparisonTab === 'ai-edited' && aiResult
      ? aiResult.imageUrl
      : comparisonTab === 'local-protected' && protectedUrl
      ? protectedUrl
      : comparisonTab === 'clean-png' && cleanedUrl
      ? cleanedUrl
      : previewUrl;

  return (
    <div className="space-y-6">
      {/* Header & Step Bar */}
      <div className="rounded-2xl border border-[#DCE8F5] bg-white p-5 sm:p-6 shadow-xs space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="font-display text-2xl font-bold text-[#0F172A]">Metadata Shield</h1>
              {isDemoSample && <StatusBadge tone="warning" label="DEMO DATA" icon="warning" />}
              <StatusBadge
                tone="success"
                label="Photo EXIF + OCR + Image Protection"
                icon="shield"
              />
            </div>
            <p className="text-sm text-[#334155]">
              Intelligent Photo &amp; Image Privacy Scanner: inspect EXIF/GPS tags, detect sensitive
              text via local OCR, apply pixel blur/pixelate/cover, strip metadata into clean PNGs,
              and optionally run Gemini AI visual editing on pre-redacted derivatives.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleLoadDemoPhoto}
              className="min-h-[44px] inline-flex items-center gap-2 rounded-xl border border-[#FDE68A] bg-[#FFF8E5] px-4 py-2 text-sm font-semibold text-[#B45309] hover:bg-[#FEF3C7] transition-colors whitespace-nowrap shrink-0"
            >
              <FlaskConical className="w-4 h-4" aria-hidden="true" />
              <span>Load Demo EXIF Photo</span>
            </button>
            {file && (
              <button
                type="button"
                onClick={resetWorkspace}
                className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-[#DCE8F5] bg-white px-3.5 py-2 text-sm font-medium text-[#334155] hover:bg-[#F2F8FF] transition-colors whitespace-nowrap shrink-0"
              >
                <RotateCcw className="w-4 h-4" aria-hidden="true" />
                <span>Start Over</span>
              </button>
            )}
          </div>
        </div>

        <StepIndicator currentStep={currentStep} />

        {demoMode && !file && (
          <div className="rounded-xl border border-[#FDE68A] bg-[#FFF8E5] px-4 py-3 text-xs sm:text-sm text-[#92400E]">
            <strong>Demo Helper Active:</strong> Click &ldquo;Load Demo EXIF Photo&rdquo; to
            generate a synthetic JPEG containing genuine binary EXIF &amp; GPS headers plus a sample
            visitor ID badge so you can test metadata stripping, image OCR, blur/pixelate/cover, and
            AI image editing safely.
          </div>
        )}
      </div>

      {/* Validation Error Banner */}
      {validationError && (
        <div
          role="alert"
          className="rounded-2xl border border-[#FECACA] bg-[#FFF1F0] p-4 sm:p-5 flex flex-wrap items-start justify-between gap-4 text-sm"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-[#DC2626] shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <p className="font-semibold text-[#0F172A]">Unable to inspect image</p>
              <p className="mt-0.5 text-[#334155]">{validationError}</p>
            </div>
          </div>

          {redirectToDocuments && (
            <button
              type="button"
              onClick={() => setActiveModule('document-shield')}
              className="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl bg-[#0EA5E9] px-4 py-2 text-xs sm:text-sm font-semibold text-white hover:bg-[#0284C7]"
            >
              <span>Open Document Shield</span>
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </button>
          )}
        </div>
      )}

      {/* Empty Upload State */}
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
              isDraggingFile ? 'border-[#0D9488] bg-[#EAF8F0]' : 'border-[#CBD5E1] bg-[#F8FBFF]'
            }`}
          >
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#EAF8F0] border border-[#A7F3D0] text-[#0F766E]">
              <ImageIcon className="w-7 h-7" aria-hidden="true" />
            </div>

            <h2 className="mt-4 font-display text-xl font-bold text-[#0F172A]">
              Select a Photo or Image (JPG, JPEG, or PNG)
            </h2>
            <p className="mx-auto mt-2 max-w-xl text-sm text-[#334155]">
              Inspect hidden EXIF, GPS, device, and timestamp metadata AND scan visual text in ID
              photos, screenshots, or camera captures locally. For TXT, PDF, or Word DOCX
              documents, use{' '}
              <button
                type="button"
                onClick={() => setActiveModule('document-shield')}
                className="font-semibold text-[#0284C7] underline"
              >
                Document Shield
              </button>
              .
            </p>

            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
              <input
                ref={fileInputRef}
                type="file"
                accept=".jpg,.jpeg,.png,image/jpeg,image/png"
                className="sr-only"
                aria-label="Choose JPG or PNG photo"
                onChange={(e) => {
                  const chosen = e.target.files?.[0];
                  if (chosen) void handleSelectedFile(chosen, false);
                  e.target.value = '';
                }}
              />
              <input
                ref={cameraInputRef}
                type="file"
                accept="image/jpeg,image/png"
                capture="environment"
                className="sr-only"
                aria-label="Capture photo with device camera"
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
                <span>Upload Photo (JPG / PNG)</span>
              </button>

              <button
                type="button"
                onClick={() => cameraInputRef.current?.click()}
                className="min-h-[44px] inline-flex items-center gap-2 rounded-xl border border-[#DCE8F5] bg-white px-4 py-2.5 text-sm font-semibold text-[#0F172A] hover:bg-[#EAF4FF] transition-colors"
              >
                <Camera className="w-4 h-4 text-[#0284C7]" aria-hidden="true" />
                <span>Take Photo</span>
              </button>

              <button
                type="button"
                onClick={handleLoadDemoPhoto}
                className="min-h-[44px] inline-flex items-center gap-2 rounded-xl border border-[#FDE68A] bg-[#FFF8E5] px-4 py-2.5 text-sm font-semibold text-[#B45309] hover:bg-[#FEF3C7] transition-colors"
              >
                <FlaskConical className="w-4 h-4" aria-hidden="true" />
                <span>Load Demo EXIF Photo</span>
              </button>
            </div>

            {!isOnline && (
              <p className="mt-4 text-xs font-medium text-[#B45309]">
                Offline mode detected: EXIF inspection &amp; Canvas pixel protection stay active; if
                OCR data isn&apos;t cached yet, Manual Protection Box mode stays available.
              </p>
            )}
          </div>
        </section>
      )}

      {/* Active Photo & Image Privacy Workspace */}
      {file && previewUrl && imageDims && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Column: Interactive Photo Surface, Manual Box Drawing, Comparison Tabs & Clean PNG */}
          <section className="lg:col-span-6 space-y-5">
            <div className="rounded-2xl border border-[#DCE8F5] bg-white p-5 space-y-4 shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EAF4FF] pb-3">
                <div>
                  <h2 className="text-base font-bold text-[#0F172A] truncate max-w-xs sm:max-w-sm">
                    {file.name}
                  </h2>
                  <p className="text-xs text-[#64748B] tabular-nums">
                    {imageDims.width} × {imageDims.height} px · {formatBytes(file.size)} · Original
                    untouched in memory
                  </p>
                </div>

                {comparisonTab === 'original' && (
                  <div
                    className="inline-flex rounded-xl border border-[#DCE8F5] bg-[#F2F8FF] p-1"
                    role="group"
                    aria-label="Photo overlay preview mode"
                  >
                    <button
                      type="button"
                      onClick={() => setPreviewMode('highlights')}
                      className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors ${
                        previewMode === 'highlights'
                          ? 'bg-white text-[#0284C7] shadow-xs'
                          : 'text-[#64748B] hover:text-[#0F172A]'
                      }`}
                    >
                      Guide Boxes
                    </button>
                    <button
                      type="button"
                      onClick={() => setPreviewMode('protected')}
                      className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors ${
                        previewMode === 'protected'
                          ? 'bg-[#0F172A] text-white shadow-xs'
                          : 'text-[#64748B] hover:text-[#0F172A]'
                      }`}
                    >
                      Protection Preview
                    </button>
                  </div>
                )}
              </div>

              {/* Comparison View Tabs when derivatives are generated */}
              {(cleanedUrl || protectedUrl || aiResult) && (
                <div
                  className="flex flex-wrap gap-1.5 rounded-xl border border-[#DCE8F5] bg-[#F8FBFF] p-1.5"
                  role="tablist"
                  aria-label="Image versions comparison"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={comparisonTab === 'original'}
                    onClick={() => setComparisonTab('original')}
                    className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold ${
                      comparisonTab === 'original'
                        ? 'bg-white text-[#0284C7] shadow-xs'
                        : 'text-[#475569] hover:text-[#0F172A]'
                    }`}
                  >
                    Original (Interactive)
                  </button>
                  {protectedUrl && (
                    <button
                      type="button"
                      role="tab"
                      aria-selected={comparisonTab === 'local-protected'}
                      onClick={() => setComparisonTab('local-protected')}
                      className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold ${
                        comparisonTab === 'local-protected'
                          ? 'bg-white text-[#0F766E] shadow-xs'
                          : 'text-[#475569] hover:text-[#0F172A]'
                      }`}
                    >
                      Locally Protected PNG
                    </button>
                  )}
                  {cleanedUrl && (
                    <button
                      type="button"
                      role="tab"
                      aria-selected={comparisonTab === 'clean-png'}
                      onClick={() => setComparisonTab('clean-png')}
                      className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold ${
                        comparisonTab === 'clean-png'
                          ? 'bg-white text-[#0F766E] shadow-xs'
                          : 'text-[#475569] hover:text-[#0F172A]'
                      }`}
                    >
                      Metadata-Clean PNG
                    </button>
                  )}
                  {aiResult && (
                    <button
                      type="button"
                      role="tab"
                      aria-selected={comparisonTab === 'ai-edited'}
                      onClick={() => setComparisonTab('ai-edited')}
                      className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold ${
                        comparisonTab === 'ai-edited'
                          ? 'bg-white text-[#B45309] shadow-xs'
                          : 'text-[#475569] hover:text-[#0F172A]'
                      }`}
                    >
                      AI-Edited Derivative
                    </button>
                  )}
                </div>
              )}

              {/* Manual Protection Box Drawing Toolbar */}
              {comparisonTab === 'original' && (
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
                        {drawMode ? 'Drawing Manual Box: ON' : 'Draw Manual Protection Box'}
                      </span>
                    </button>
                    <span className="text-xs text-[#475569] hidden sm:inline">
                      Cover faces, signatures, plates, or missed text.
                    </span>
                  </div>
                  {manualBoxes.length > 0 && (
                    <span className="text-xs font-semibold text-[#0F766E] tabular-nums">
                      {manualBoxes.length} box{manualBoxes.length === 1 ? '' : 'es'}
                    </span>
                  )}
                </div>
              )}

              {/* Interactive Canvas Surface */}
              <div className="overflow-hidden rounded-xl border border-[#DCE8F5] bg-[#F8FAFC]">
                <div
                  ref={overlayRef}
                  onPointerDown={handleOverlayPointerDown}
                  onPointerMove={handleOverlayPointerMove}
                  onPointerUp={handleOverlayPointerUp}
                  data-testid="metadata-photo-surface"
                  className={`relative select-none ${
                    drawMode && comparisonTab === 'original' ? 'cursor-crosshair touch-none' : ''
                  }`}
                >
                  <img
                    src={activePreviewImageUrl || previewUrl}
                    alt={`Photo preview ${file.name}`}
                    draggable={false}
                    className="block w-full h-auto"
                  />

                  {/* Interactive boxes only on original interactive surface */}
                  {comparisonTab === 'original' &&
                    activeFindings.map((finding) => {
                      const leftPct = (finding.bbox.x / imageDims.width) * 100;
                      const topPct = (finding.bbox.y / imageDims.height) * 100;
                      const widthPct = (finding.bbox.width / imageDims.width) * 100;
                      const heightPct = (finding.bbox.height / imageDims.height) * 100;

                      if (!finding.selected && previewMode === 'protected') return null;

                      const protectedClass =
                        protectionStyle === 'blur'
                          ? 'backdrop-blur-md bg-slate-900/25 border border-slate-400'
                          : protectionStyle === 'pixelate'
                          ? 'bg-[#0F172A]/85 border border-[#38BDF8]'
                          : 'bg-[#0F172A] border border-[#0F172A]';

                      return (
                        <button
                          key={finding.id}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            if (!drawMode) toggleFindingSelected(finding.id);
                          }}
                          title={`${finding.label} (${finding.maskedValue})`}
                          style={{
                            left: `${leftPct}%`,
                            top: `${topPct}%`,
                            width: `${widthPct}%`,
                            height: `${heightPct}%`,
                          }}
                          className={`absolute transition-colors ${
                            drawMode ? 'pointer-events-none' : ''
                          } ${
                            previewMode === 'protected' && finding.selected
                              ? protectedClass
                              : finding.selected
                              ? 'border-2 border-[#0EA5E9] bg-[#0EA5E9]/20'
                              : 'border-2 border-dashed border-[#94A3B8] bg-slate-200/20'
                          }`}
                        />
                      );
                    })}

                  {comparisonTab === 'original' &&
                    manualBoxes.map((box) => (
                      <div
                        key={box.id}
                        style={{
                          left: `${(box.bbox.x / imageDims.width) * 100}%`,
                          top: `${(box.bbox.y / imageDims.height) * 100}%`,
                          width: `${(box.bbox.width / imageDims.width) * 100}%`,
                          height: `${(box.bbox.height / imageDims.height) * 100}%`,
                        }}
                        className={`absolute pointer-events-none ${
                          previewMode === 'protected'
                            ? protectionStyle === 'blur'
                              ? 'backdrop-blur-md bg-slate-900/25'
                              : 'bg-[#0F172A]'
                            : 'border-2 border-[#0D9488] bg-[#0D9488]/25'
                        }`}
                      />
                    ))}

                  {dragBox && comparisonTab === 'original' && (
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

              {/* Clean Metadata-Only PNG / JPG Export */}
              <div className="space-y-2.5 pt-1">
                {isDemoSample && (
                  <button
                    type="button"
                    onClick={() => setLastDownload(downloadFile(file, file.name))}
                    className="w-full min-h-[40px] inline-flex items-center justify-center gap-2 rounded-xl border border-[#DCE8F5] bg-[#F8FBFF] px-3.5 py-2 text-xs font-semibold text-[#334155] hover:bg-[#EAF4FF]"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Download Original Synthetic EXIF JPEG</span>
                  </button>
                )}

                <button
                  type="button"
                  disabled={cleaningPng || parsingMetadata}
                  onClick={() => void handleExportCleanImage('png')}
                  className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 rounded-xl bg-[#0D9488] px-5 py-3 text-sm font-semibold text-white hover:bg-[#0F766E] disabled:bg-[#CBD5E1] transition-colors"
                >
                  <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                  <span>
                    {cleaningPng
                      ? 'Re-encoding Metadata-Clean Image...'
                      : 'Strip Metadata Only (Export Clean PNG & JPG)'}
                  </span>
                </button>

                {cleanedBlob && (
                  <div className="rounded-xl border border-[#A7F3D0] bg-[#EAF8F0] px-4 py-3 flex flex-wrap items-center justify-between gap-2">
                    <StatusBadge tone="success" label="Metadata-Clean Copies Ready" icon="check" />
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          const baseName = file.name.replace(/\.[^.]+$/, '') || 'photo';
                          setLastDownload(
                            downloadFile(cleanedBlob, `docveil-clean-${baseName}.png`, {
                              mimeType: 'image/png',
                            })
                          );
                        }}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[#A7F3D0] bg-white px-3 py-1.5 text-xs font-semibold text-[#0F766E] hover:bg-[#F2F8FF]"
                      >
                        <Download className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Clean PNG ({formatBytes(cleanedBlob.size)})</span>
                      </button>
                      {cleanedJpgBlob && (
                        <button
                          type="button"
                          onClick={() => {
                            const baseName = file.name.replace(/\.[^.]+$/, '') || 'photo';
                            setLastDownload(
                              downloadFile(cleanedJpgBlob, `docveil-clean-${baseName}.jpg`, {
                                mimeType: 'image/jpeg',
                              })
                            );
                          }}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[#A7F3D0] bg-white px-3 py-1.5 text-xs font-semibold text-[#0F766E] hover:bg-[#F2F8FF]"
                        >
                          <Download className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Clean JPG ({formatBytes(cleanedJpgBlob.size)})</span>
                        </button>
                      )}
                    </div>
                  </div>
                )}

                <DownloadStatusBanner result={lastDownload} />
              </div>
            </div>

            {/* Experimental / Optional Gemini AI Image Editing Card */}
            <div className="rounded-2xl border border-[#BAE6FD] bg-white p-5 space-y-4 shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Wand2 className="w-4 h-4 text-[#0284C7]" aria-hidden="true" />
                  <h2 className="text-base font-bold text-[#0F172A]">
                    AI-Protected Image Editing (Gemini)
                  </h2>
                </div>
                <StatusBadge tone="info" label="Pre-Redacted Before Upload" icon="shield" />
              </div>

              <p className="text-xs leading-relaxed text-[#334155]">
                Applies local opaque Canvas pixel redaction <strong>first</strong>, then asks Gemini
                image editing (<code className="font-mono-tabular">gemini-3.1-flash-lite-image</code>)
                to generate a clean edited derivative while keeping covered regions concealed.
                External processing requires explicit confirmation and a billing-enabled API key.
              </p>

              <div className="space-y-2">
                <label
                  htmlFor="ai-treatment-select"
                  className="block text-xs font-semibold text-[#0F172A]"
                >
                  Visual Treatment
                </label>
                <select
                  id="ai-treatment-select"
                  value={aiTreatment}
                  onChange={(e) => setAiTreatment(e.target.value as AiEditTreatment)}
                  className="w-full rounded-xl border border-[#CBD5E1] bg-[#F8FBFF] px-3 py-2 text-xs sm:text-sm text-[#0F172A] focus:border-[#0EA5E9] focus:outline-none"
                >
                  <option value="seamless-conceal">
                    Seamless Privacy Concealment (preserve surroundings)
                  </option>
                  <option value="studio-soften">
                    Studio Background Soften (reduce background clutter)
                  </option>
                  <option value="clean-matte">
                    Clean Archival Matte (balanced lighting + solid blocks)
                  </option>
                </select>
              </div>

              <button
                type="button"
                disabled={aiGenerating}
                onClick={() => {
                  setAiError(null);
                  setAiConsentOpen(true);
                }}
                className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 rounded-xl bg-[#0EA5E9] px-5 py-3 text-sm font-bold tracking-wide text-white hover:bg-[#0284C7] disabled:bg-[#CBD5E1] transition-colors"
              >
                <Sparkles className="w-4 h-4" aria-hidden="true" />
                <span>
                  {aiGenerating
                    ? 'GENERATING AI-PROTECTED IMAGE...'
                    : 'GENERATE AI-PROTECTED IMAGE'}
                </span>
              </button>

              {aiError && (
                <div
                  role="alert"
                  className="rounded-xl border border-[#FECACA] bg-[#FFF1F0] p-3.5 text-xs text-[#991B1B] space-y-1"
                >
                  <p className="font-semibold text-[#0F172A]">
                    AI Image Editing Could Not Complete
                  </p>
                  <p className="text-[#334155]">{aiError}</p>
                </div>
              )}

              {aiResult && (
                <div className="rounded-xl border border-[#FDE68A] bg-[#FFFDF5] p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <StatusBadge
                      tone="warning"
                      label="AI-Edited Derivative — Inspect Before Sharing"
                      icon="warning"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const baseName = file.name.replace(/\.[^.]+$/, '') || 'photo';
                        setLastDownload(
                          downloadFile(
                            aiResult.cleanPngBlob,
                            `docveil-ai-protected-${baseName}.png`,
                            { mimeType: 'image/png' }
                          )
                        );
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#0D9488] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0F766E]"
                    >
                      <Download className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Download Clean AI PNG</span>
                    </button>
                  </div>

                  <img
                    src={aiResult.imageUrl}
                    alt="AI-edited privacy derivative"
                    className="w-full max-h-56 object-contain rounded-lg border border-[#FDE68A] bg-white"
                  />

                  <div className="text-xs text-[#475569] space-y-1">
                    <p>
                      <strong className="text-[#0F172A]">Post-Generation Checks:</strong>{' '}
                      Metadata fields after Canvas PNG strip:{' '}
                      <strong className="text-[#0F766E]">
                        {aiResult.metadataFieldCountAfterStrip}
                      </strong>{' '}
                      · Local OCR pattern check:{' '}
                      <strong className="text-[#0F172A]">
                        {aiResult.ocrPatternRemainingCount >= 0
                          ? `${aiResult.ocrPatternRemainingCount} supported pattern(s) detected`
                          : 'OCR skipped'}
                      </strong>
                    </p>
                    <p>
                      AI output may subtly alter pixels or background textures. Always inspect the
                      generated derivative side-by-side before sharing.
                    </p>
                  </div>
                </div>
              )}
            </div>
          </section>

          {/* Right Column: Visual OCR Findings, Pixel Protection Controls, EXIF Inspection & Verification */}
          <section className="lg:col-span-6 space-y-5">
            {/* Image OCR Progress & Visual Findings Card */}
            {(ocrPhase === 'loading-worker' || ocrPhase === 'scanning') && (
              <div className="rounded-2xl border border-[#BAE6FD] bg-white p-5 space-y-3 shadow-xs">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 font-semibold text-[#0F172A]">
                    <ScanSearch className="w-5 h-5 text-[#0284C7]" aria-hidden="true" />
                    <span>Scanning Photo Locally for Sensitive Text</span>
                  </div>
                  <span className="font-mono-tabular text-sm font-semibold text-[#0284C7]">
                    {ocrProgress}%
                  </span>
                </div>
                <div className="h-2.5 w-full overflow-hidden rounded-full bg-[#EAF4FF]">
                  <div
                    className="h-full rounded-full bg-[#0EA5E9] transition-all duration-200"
                    style={{ width: `${Math.max(8, ocrProgress)}%` }}
                  />
                </div>
                <p className="text-xs text-[#475569]">{ocrStatusText}</p>
              </div>
            )}

            {ocrPhase === 'ocr-error' && ocrErrorMessage && (
              <div
                role="alert"
                className="rounded-2xl border border-[#FDE68A] bg-[#FFF8E5] p-4 space-y-2 text-xs sm:text-sm text-[#334155]"
              >
                <p className="font-semibold text-[#0F172A]">
                  Automated Image OCR Unavailable — Manual Box Mode Active
                </p>
                <p>{ocrErrorMessage}</p>
              </div>
            )}

            {/* Visual OCR Findings & Pixel Protection Export */}
            {(ocrPhase === 'ready' || ocrPhase === 'ocr-error') && (
              <div className="rounded-2xl border border-[#DCE8F5] bg-white p-5 space-y-4 shadow-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-base font-bold text-[#0F172A]">
                    Image Text Detection &amp; Pixel Protection
                  </h2>
                  <span className="text-xs text-[#64748B] tabular-nums">
                    OCR tokens: {ocrWordCount} · Queued: {totalBoxesToProtect}
                  </span>
                </div>

                {ocrPhase === 'ready' && (
                  <>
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

                    {activeFindings.length > 0 ? (
                      <ul className="space-y-2 max-h-56 overflow-y-auto pr-1">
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
                                    <span className="text-xs sm:text-sm font-semibold text-[#0F172A]">
                                      {finding.label}
                                    </span>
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
                    ) : (
                      <p className="text-xs text-[#475569]">
                        No supported personal text patterns detected via OCR. Draw Manual Protection
                        Boxes on the left if you want to blur or cover visual objects.
                      </p>
                    )}
                  </>
                )}

                {manualBoxes.length > 0 && (
                  <div className="space-y-1.5 border-t border-[#EAF4FF] pt-3">
                    <p className="text-xs font-bold text-[#0F766E]">
                      Manual Protection Regions ({manualBoxes.length})
                    </p>
                    <ul className="space-y-1.5">
                      {manualBoxes.map((box) => (
                        <li
                          key={box.id}
                          className="flex items-center justify-between rounded-lg border border-[#A7F3D0] bg-[#EAF8F0] px-3 py-1.5 text-xs"
                        >
                          <span className="font-medium text-[#0F766E] tabular-nums">
                            {box.label} ({box.bbox.width}×{box.bbox.height} px)
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setManualBoxes((prev) => prev.filter((b) => b.id !== box.id));
                              setProtectedBlob(null);
                              setOcrVerificationResult(null);
                            }}
                            className="font-semibold text-[#DC2626] hover:underline"
                          >
                            Remove
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* Pixel Protection Style Selector */}
                <div className="border-t border-[#EAF4FF] pt-3 space-y-2">
                  <span className="block text-xs font-bold text-[#0F172A]">
                    Pixel Protection Style
                  </span>
                  <div className="grid grid-cols-3 gap-2">
                    {(
                      [
                        ['opaque', 'Solid Cover'],
                        ['blur', 'Blur'],
                        ['pixelate', 'Pixelate'],
                      ] as Array<[PhotoProtectionStyle, string]>
                    ).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => {
                          setProtectionStyle(key);
                          setProtectedBlob(null);
                        }}
                        className={`rounded-xl border px-3 py-2 text-xs font-semibold transition-colors ${
                          protectionStyle === key
                            ? 'border-[#0EA5E9] bg-[#EAF4FF] text-[#0284C7]'
                            : 'border-[#DCE8F5] bg-[#F8FBFF] text-[#334155] hover:bg-white'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <button
                  type="button"
                  disabled={totalBoxesToProtect === 0 || exportingProtected || verifyingProtected}
                  onClick={() => void handleExportProtectedImage()}
                  className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 rounded-xl bg-[#0EA5E9] px-5 py-3 text-sm font-semibold text-white hover:bg-[#0284C7] disabled:bg-[#CBD5E1] disabled:text-[#475569] transition-colors"
                >
                  <Layers className="w-4 h-4" aria-hidden="true" />
                  <span>
                    {exportingProtected
                      ? 'Burning Pixel Protection & Verifying...'
                      : `Export Protected Image (${protectionStyle === 'opaque' ? 'Solid Cover' : protectionStyle === 'blur' ? 'Blur' : 'Pixelate'} + Clean EXIF)`}
                  </span>
                </button>

                {protectedBlob && (
                  <div className="rounded-xl border border-[#A7F3D0] bg-[#EAF8F0] p-3.5 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <StatusBadge tone="success" label="Protected Images Ready" icon="check" />
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            const baseName = file.name.replace(/\.[^.]+$/, '') || 'photo';
                            setLastDownload(
                              downloadFile(protectedBlob, `docveil-protected-${baseName}.png`, {
                                mimeType: 'image/png',
                              })
                            );
                          }}
                          className="inline-flex items-center gap-1 rounded-lg bg-white border border-[#A7F3D0] px-2.5 py-1.5 text-xs font-semibold text-[#0F766E]"
                        >
                          <Download className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Protected PNG</span>
                        </button>
                        {protectedJpgBlob && (
                          <button
                            type="button"
                            onClick={() => {
                              const baseName = file.name.replace(/\.[^.]+$/, '') || 'photo';
                              setLastDownload(
                                downloadFile(protectedJpgBlob, `docveil-protected-${baseName}.jpg`, {
                                  mimeType: 'image/jpeg',
                                })
                              );
                            }}
                            className="inline-flex items-center gap-1 rounded-lg bg-white border border-[#A7F3D0] px-2.5 py-1.5 text-xs font-semibold text-[#0F766E]"
                          >
                            <Download className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Protected JPG</span>
                          </button>
                        )}
                        {highlightedCopyBlob && (
                          <button
                            type="button"
                            onClick={() => {
                              const baseName = file.name.replace(/\.[^.]+$/, '') || 'photo';
                              setLastDownload(
                                downloadFile(
                                  highlightedCopyBlob,
                                  `docveil-highlighted-${baseName}.png`,
                                  { mimeType: 'image/png' }
                                )
                              );
                            }}
                            className="inline-flex items-center gap-1 rounded-lg bg-[#FFF8E5] border border-[#FDE68A] px-2.5 py-1.5 text-xs font-semibold text-[#B45309]"
                          >
                            <Highlighter className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Highlighted Copy</span>
                          </button>
                        )}
                      </div>
                    </div>

                    <DownloadStatusBanner result={lastDownload} />

                    {ocrVerificationResult && (
                      <div className="rounded-lg bg-white border border-[#DCE8F5] p-3 text-xs space-y-1">
                        <div className="flex items-center gap-1.5 font-semibold text-[#0F172A]">
                          {ocrVerificationResult.remainingMatchCount === 0 ? (
                            <ShieldCheck className="w-4 h-4 text-[#0F766E]" aria-hidden="true" />
                          ) : (
                            <ShieldAlert className="w-4 h-4 text-[#B45309]" aria-hidden="true" />
                          )}
                          <span>Post-Export Re-Scan Verification</span>
                        </div>
                        <p className="text-[#0F172A]">{ocrVerificationResult.summaryText}</p>
                        {protectedMetaCheck && (
                          <p className="text-[#0F766E] font-medium">
                            Metadata fields remaining in protected PNG:{' '}
                            {protectedMetaCheck.totalFieldsFound}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Embedded Metadata (EXIF/GPS/Device/Timestamp) Inspection Card */}
            {parsingMetadata && (
              <div className="rounded-2xl border border-[#BAE6FD] bg-white p-6 text-sm text-[#334155]">
                Parsing embedded EXIF, GPS, TIFF, and XMP headers locally...
              </div>
            )}

            {inspection && (
              <div className="space-y-4">
                <div
                  className={`rounded-2xl border p-5 space-y-2 ${
                    inspection.totalFieldsFound > 0
                      ? 'border-[#FDE68A] bg-[#FFF8E5]'
                      : 'border-[#A7F3D0] bg-[#EAF8F0]'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-base font-bold text-[#0F172A]">
                      {inspection.totalFieldsFound > 0
                        ? `${inspection.totalFieldsFound} Embedded Metadata Field(s) Found`
                        : 'No Supported EXIF / GPS Metadata Found'}
                    </h2>
                    <StatusBadge
                      tone={
                        inspection.hasGps
                          ? 'caution'
                          : inspection.totalFieldsFound > 0
                          ? 'warning'
                          : 'success'
                      }
                      label={
                        inspection.hasGps
                          ? 'GPS Coordinates Exposed'
                          : inspection.totalFieldsFound > 0
                          ? 'Metadata Present'
                          : 'Clean (Supported Tags)'
                      }
                      icon={
                        inspection.hasGps
                          ? 'caution'
                          : inspection.totalFieldsFound > 0
                          ? 'warning'
                          : 'check'
                      }
                    />
                  </div>
                  <p className="text-xs sm:text-sm text-[#334155]">
                    {inspection.totalFieldsFound > 0
                      ? 'Below are only the EXIF/GPS tags extracted locally by exifr from your photo.'
                      : 'No EXIF, GPS, or camera tags readable by exifr were detected in this image.'}
                  </p>
                </div>

                {inspection.groups.map((group) => (
                  <article
                    key={group.id}
                    className="rounded-2xl border border-[#DCE8F5] bg-white p-4 sm:p-5 space-y-2.5 shadow-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        {renderGroupIcon(group.id)}
                        <h3 className="text-sm font-bold text-[#0F172A]">{group.title}</h3>
                      </div>

                      <div className="flex items-center gap-2">
                        {group.id === 'gps' && group.status === 'Found' && (
                          <button
                            type="button"
                            onClick={() => setRevealGps((v) => !v)}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#DCE8F5] bg-[#F8FBFF] px-2.5 py-1 text-xs font-medium text-[#334155] hover:bg-[#EAF4FF]"
                          >
                            {revealGps ? (
                              <>
                                <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>Mask GPS</span>
                              </>
                            ) : (
                              <>
                                <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>Reveal GPS</span>
                              </>
                            )}
                          </button>
                        )}
                        <StatusBadge
                          tone={
                            group.status === 'Found'
                              ? group.id === 'gps'
                                ? 'caution'
                                : 'warning'
                              : group.status === 'Not readable'
                              ? 'neutral'
                              : 'success'
                          }
                          label={group.status}
                          icon={
                            group.status === 'Found'
                              ? 'warning'
                              : group.status === 'Not readable'
                              ? 'unavailable'
                              : 'check'
                          }
                        />
                      </div>
                    </div>

                    <p className="text-xs text-[#475569]">{group.riskExplanation}</p>

                    {group.fields.length > 0 && (
                      <dl className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                        {group.fields.map((field) => {
                          const displayVal =
                            field.sensitive && !revealGps
                              ? field.maskedValue ?? 'Masked'
                              : field.value;
                          return (
                            <div
                              key={field.key}
                              className="rounded-xl border border-[#EAF4FF] bg-[#F8FBFF] px-3 py-2"
                            >
                              <dt className="text-xs font-medium text-[#64748B]">{field.label}</dt>
                              <dd className="mt-0.5 font-mono-tabular text-xs font-semibold text-[#0F172A] break-all">
                                {displayVal}
                              </dd>
                            </div>
                          );
                        })}
                      </dl>
                    )}
                  </article>
                ))}

                {/* Before vs. After Clean PNG Verification Table */}
                {afterMetadataCheck && (
                  <div className="rounded-2xl border border-[#A7F3D0] bg-white p-5 space-y-3 shadow-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h2 className="text-sm sm:text-base font-bold text-[#0F172A]">
                        Post-Export Metadata Verification
                      </h2>
                      <StatusBadge
                        tone={afterMetadataCheck.totalFieldsFound === 0 ? 'success' : 'warning'}
                        label={
                          afterMetadataCheck.totalFieldsFound === 0
                            ? 'Supported Metadata Cleared'
                            : 'Some Fields Still Readable'
                        }
                        icon="check"
                      />
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs border-collapse">
                        <thead>
                          <tr className="border-b border-[#DCE8F5] text-[#64748B]">
                            <th className="py-2 pr-3 font-semibold">Category</th>
                            <th className="py-2 pr-3 font-semibold">Original</th>
                            <th className="py-2 font-semibold">Exported Clean PNG</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#EAF4FF]">
                          {inspection.groups.map((beforeGroup) => {
                            const afterGroup = afterMetadataCheck.groups.find(
                              (g) => g.id === beforeGroup.id
                            );
                            return (
                              <tr key={beforeGroup.id}>
                                <td className="py-2 pr-3 font-medium text-[#0F172A]">
                                  {beforeGroup.title}
                                </td>
                                <td className="py-2 pr-3 font-mono-tabular text-[#334155]">
                                  {beforeGroup.status} ({beforeGroup.fields.length})
                                </td>
                                <td className="py-2 font-mono-tabular font-semibold text-[#0F766E]">
                                  {afterGroup?.status ?? 'Not checked'} (
                                  {afterGroup?.fields.length ?? 0})
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {/* Unified Report Center Log Button */}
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

      {/* Explicit Consent Modal Before Calling Server-Side Gemini Image Edit */}
      <ConfirmDialog
        open={aiConsentOpen}
        title="Confirm AI Image Editing (External Processing)"
        description="DOCVEIL will first apply opaque Canvas pixel redaction locally over your selected regions, strip metadata, and send ONLY that pre-redacted derivative to the server-side Gemini image model."
        confirmLabel="I Consent — Generate AI-Edited Derivative"
        cancelLabel="Cancel"
        tone="warning"
        onCancel={() => setAiConsentOpen(false)}
        onConfirm={() => void handleExecuteGeminiEdit()}
        extraContent={
          <div className="rounded-xl border border-[#FDE68A] bg-[#FFF8E5] p-3.5 text-xs text-[#92400E] space-y-1.5">
            <p>
              <strong>Pre-redacted regions applied locally:</strong> {totalBoxesToProtect} region(s)
              will be obscured with solid blocks before leaving your browser.
              {totalBoxesToProtect === 0 &&
                ' (No sensitive boxes are currently selected; consider selecting OCR findings or drawing manual boxes first if private content is visible.)'}
            </p>
            <p>
              <strong>Important notice:</strong> Uses server-side Gemini API quota/billing and may
              subtly alter non-protected textures. Always visually inspect the output before sharing.
            </p>
          </div>
        }
      />
    </div>
  );
};
