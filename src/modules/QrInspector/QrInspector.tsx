import React, { useCallback, useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import QRCode from 'qrcode';
import {
  AlertTriangle,
  ArrowUpRight,
  Camera,
  CameraOff,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileJson,
  FlaskConical,
  Info,
  Laptop,
  QrCode,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Upload,
} from 'lucide-react';
import { useSession } from '../../context/SessionContext';
import { StepIndicator } from '../../components/common/StepIndicator';
import { StatusBadge } from '../../components/common/StatusBadge';
import { ConfirmDialog } from '../../components/common/ConfirmDialog';
import type { QrAnalysisResult, QrTransferPayloadV1, WorkflowStep } from '../../types/docveil';
import { decodeImageFromBlob, validateImageFile } from '../../utils/fileValidation';
import {
  analyzeQrPayload,
  buildTransferPayload,
  encodeTransferCode,
  validateAndParseTransferPayload,
} from '../../utils/qrAnalyzer';
import { generateDemoQrSamples, type DemoQrSample } from '../../utils/syntheticDemo';
import { DownloadStatusBanner } from '../../components/common/DownloadStatusBanner';
import { downloadFile, type DownloadResult } from '../../utils/download';

type CameraTarget = 'none' | 'inspect' | 'import-handoff';

function decodeQrFromImageElement(img: HTMLImageElement): string | null {
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const decoded = jsQR(imageData.data, imageData.width, imageData.height, {
    inversionAttempts: 'attemptBoth',
  });
  return decoded ? decoded.data : null;
}

export const QrInspector: React.FC = () => {
  const { addReportEntry, demoMode, registerCleanup, sessionEpoch, unregisterCleanup } =
    useSession();

  const [cameraTarget, setCameraTarget] = useState<CameraTarget>('none');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const [sourceLabel, setSourceLabel] = useState<string>('');
  const [isDemoSample, setIsDemoSample] = useState<boolean>(false);
  const [analysis, setAnalysis] = useState<QrAnalysisResult | null>(null);
  const [scannedTimestamp, setScannedTimestamp] = useState<string>('');
  const [copiedUrl, setCopiedUrl] = useState<boolean>(false);
  const [openConfirmOpen, setOpenConfirmOpen] = useState<boolean>(false);
  const [reportLogged, setReportLogged] = useState<boolean>(false);

  // Demo QR Samples
  const [demoSamples, setDemoSamples] = useState<DemoQrSample[]>([]);
  const [showDemoSamples, setShowDemoSamples] = useState<boolean>(false);

  // Two-Device Sender: Transfer QR state
  const [transferPayload, setTransferPayload] = useState<QrTransferPayloadV1 | null>(null);
  const [transferQrDataUrl, setTransferQrDataUrl] = useState<string | null>(null);
  const [transferCodeCopied, setTransferCodeCopied] = useState<boolean>(false);
  const [lastDownload, setLastDownload] = useState<DownloadResult | null>(null);

  // Two-Device Receiver: Import from Phone state
  const [importPanelOpen, setImportPanelOpen] = useState<boolean>(false);
  const [importCodeInput, setImportCodeInput] = useState<string>('');
  const [importError, setImportError] = useState<string | null>(null);
  const [importedPayload, setImportedPayload] = useState<QrTransferPayloadV1 | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const scanCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraCaptureInputRef = useRef<HTMLInputElement | null>(null);
  const jsonImportInputRef = useRef<HTMLInputElement | null>(null);
  const handoffQrUploadRef = useRef<HTMLInputElement | null>(null);

  const stopCamera = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // Ignore track stop errors
        }
      });
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraTarget('none');
  }, []);

  const resetWorkspace = useCallback(() => {
    stopCamera();
    setCameraError(null);
    setUploadError(null);
    setSourceLabel('');
    setIsDemoSample(false);
    setAnalysis(null);
    setScannedTimestamp('');
    setCopiedUrl(false);
    setOpenConfirmOpen(false);
    setReportLogged(false);
    setTransferPayload(null);
    setTransferQrDataUrl(null);
    setTransferCodeCopied(false);
    setLastDownload(null);
    setImportError(null);
    setImportedPayload(null);
    setImportCodeInput('');
  }, [stopCamera]);

  useEffect(() => {
    registerCleanup('qr-inspector', resetWorkspace);
    return () => {
      unregisterCleanup('qr-inspector');
      stopCamera();
    };
  }, [registerCleanup, unregisterCleanup, resetWorkspace, stopCamera]);

  useEffect(() => {
    if (sessionEpoch > 0) {
      resetWorkspace();
    }
  }, [sessionEpoch, resetWorkspace]);

  const processDecodedText = useCallback(
    (rawText: string, label: string, demoFlag: boolean) => {
      const res = analyzeQrPayload(rawText);
      setAnalysis(res);
      setScannedTimestamp(new Date().toISOString());
      setSourceLabel(label);
      setIsDemoSample(demoFlag);
      setImportedPayload(null);
      setTransferPayload(null);
      setTransferQrDataUrl(null);
      setReportLogged(false);
      setUploadError(null);
      setCameraError(null);
    },
    []
  );

  const handleImportTextPayload = useCallback((rawInput: string) => {
    setImportError(null);
    const result = validateAndParseTransferPayload(rawInput);
    if (!result.valid || !result.payload) {
      setImportError(result.error ?? 'Invalid DOCVEIL Transfer payload.');
      return false;
    }
    setImportedPayload(result.payload);
    setAnalysis(null);
    setReportLogged(false);
    setImportCodeInput('');
    return true;
  }, []);

  const startCamera = async (target: 'inspect' | 'import-handoff') => {
    stopCamera();
    setCameraError(null);
    setUploadError(null);

    if (typeof window !== 'undefined' && !window.isSecureContext) {
      setCameraError(
        'Camera access is blocked because this page is not in a secure context (HTTPS or localhost). Note: opening a laptop local network IP on a phone is not treated as localhost. Please use "Upload QR Image / Take Photo" below.'
      );
      return;
    }

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setCameraError(
        'This browser does not expose live camera access. Please use "Upload QR Image / Take Photo" instead.'
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: target === 'inspect' ? 'environment' : 'user' },
        audio: false,
      });
      streamRef.current = stream;
      setCameraTarget(target);

      // Attach stream once video element mounts
      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play().catch(() => {
            // Autoplay fallback handled by user tap
          });
        }
      }, 60);
    } catch (err) {
      const name = err instanceof DOMException ? err.name : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        setCameraError(
          'Camera permission was denied. You can allow camera access in browser settings or immediately use "Upload QR Image / Take Photo" below.'
        );
      } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        setCameraError(
          'No camera device was found on this device. Use "Upload QR Image / Take Photo" instead.'
        );
      } else {
        setCameraError(
          'Could not start the camera stream. Use "Upload QR Image / Take Photo" as a reliable fallback.'
        );
      }
      stopCamera();
    }
  };

  // Live QR frame scanning loop while camera is active
  useEffect(() => {
    if (cameraTarget === 'none') return;

    let active = true;
    const scanFrame = () => {
      if (!active) return;
      const video = videoRef.current;
      if (video && video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
        if (!scanCanvasRef.current) {
          scanCanvasRef.current = document.createElement('canvas');
        }
        const canvas = scanCanvasRef.current;
        if (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight) {
          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;
        }
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (ctx) {
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const code = jsQR(imageData.data, imageData.width, imageData.height, {
            inversionAttempts: 'dontInvert',
          });
          if (code && code.data) {
            if (cameraTarget === 'inspect') {
              stopCamera();
              processDecodedText(code.data, 'Live Camera Scan', false);
              return;
            } else if (cameraTarget === 'import-handoff') {
              const ok = handleImportTextPayload(code.data);
              stopCamera();
              if (!ok) {
                setImportError(
                  'Scanned QR code is not a valid DOCVEIL Transfer QR (expected schema "docveil-qr-v1").'
                );
              }
              return;
            }
          }
        }
      }
      rafRef.current = requestAnimationFrame(scanFrame);
    };

    rafRef.current = requestAnimationFrame(scanFrame);
    return () => {
      active = false;
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [cameraTarget, stopCamera, processDecodedText, handleImportTextPayload]);

  const handleUploadQrImage = async (file: File, target: 'inspect' | 'import-handoff') => {
    setUploadError(null);
    setImportError(null);
    const validation = validateImageFile(file, {
      maxSizeMb: 15,
      moduleName: 'QR Intelligence Inspector',
    });
    if (!validation.valid) {
      if (target === 'inspect') setUploadError(validation.error ?? 'Invalid image.');
      else setImportError(validation.error ?? 'Invalid image.');
      return;
    }

    try {
      const decoded = await decodeImageFromBlob(file);
      try {
        const text = decodeQrFromImageElement(decoded.image);
        if (!text) {
          const msg = `No QR code could be decoded from "${file.name}". Try a clearer, well-lit image with all four QR corners visible.`;
          if (target === 'inspect') setUploadError(msg);
          else setImportError(msg);
          return;
        }
        if (target === 'inspect') {
          processDecodedText(text, `Uploaded Image (${file.name})`, false);
        } else {
          handleImportTextPayload(text);
        }
      } finally {
        URL.revokeObjectURL(decoded.objectUrl);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to decode uploaded image.';
      if (target === 'inspect') setUploadError(msg);
      else setImportError(msg);
    }
  };

  const handleLoadDemoSamples = async () => {
    setShowDemoSamples(true);
    if (demoSamples.length === 0) {
      const samples = await generateDemoQrSamples();
      setDemoSamples(samples);
    }
  };

  const handleRunDemoSample = async (sample: DemoQrSample) => {
    // Feed the generated QR image directly through the real jsQR image decoder
    const res = await fetch(sample.dataUrl);
    const blob = await res.blob();
    const decoded = await decodeImageFromBlob(blob);
    try {
      const text = decodeQrFromImageElement(decoded.image);
      if (!text) {
        setUploadError('Could not decode demo QR sample.');
        return;
      }
      processDecodedText(text, `Demo QR: ${sample.title}`, true);
    } finally {
      URL.revokeObjectURL(decoded.objectUrl);
    }
  };

  const handleGenerateTransferQr = async () => {
    if (!analysis) return;
    const payload = buildTransferPayload(analysis, scannedTimestamp || new Date().toISOString());
    const jsonString = JSON.stringify(payload);
    const dataUrl = await QRCode.toDataURL(jsonString, {
      width: 320,
      margin: 2,
      color: { dark: '#0F172A', light: '#FFFFFF' },
      errorCorrectionLevel: 'M',
    });
    setTransferPayload(payload);
    setTransferQrDataUrl(dataUrl);
    setTransferCodeCopied(false);
  };

  const handleCopyTransferCode = async () => {
    if (!transferPayload) return;
    const code = encodeTransferCode(transferPayload);
    await navigator.clipboard.writeText(code);
    setTransferCodeCopied(true);
    setTimeout(() => setTransferCodeCopied(false), 2500);
  };

  const handleDownloadTransferJson = () => {
    if (!transferPayload) {
      setLastDownload(downloadFile(null, 'docveil-qr-transfer.json'));
      return;
    }
    const res = downloadFile(
      JSON.stringify(transferPayload, null, 2),
      'docveil-qr-transfer.json',
      { mimeType: 'application/json' }
    );
    setLastDownload(res);
  };

  const handleJsonFileImport = async (file: File) => {
    setImportError(null);
    if (file.size > 64 * 1024) {
      setImportError('Transfer JSON file is unexpectedly large (>64 KB).');
      return;
    }
    const text = await file.text();
    handleImportTextPayload(text);
  };

  const handleLogCurrentInspection = () => {
    if (analysis) {
      addReportEntry({
        module: 'qr-inspector',
        moduleTitle: 'QR Intelligence Inspector',
        sourceLabel: sourceLabel || 'QR Scan',
        isDemoData: isDemoSample,
        importedViaHandoff: false,
        detectedCategoriesOrSignals:
          analysis.triggeredSignals.length > 0
            ? analysis.triggeredSignals
            : [analysis.heuristicStatus],
        findingDetails: [
          {
            label: `Payload (${analysis.payloadTypeLabel})`,
            maskedValue:
              analysis.parsedUrl?.hostname ??
              (analysis.rawText.length > 60
                ? `${analysis.rawText.slice(0, 48)}...`
                : analysis.rawText),
            rawValue: analysis.rawText,
          },
        ],
        actionsTaken: [
          `Decoded locally via jsQR (${analysis.payloadTypeLabel})`,
          `Evaluated ${analysis.checks.length} local URL/payload heuristic rule(s)`,
          transferQrDataUrl ? 'Generated Manual Transfer QR for second device' : 'Inspected locally before opening',
        ],
        statuses: ['detected', 'user-confirmed', 'not-verified-unavailable'],
        verificationOutcome: `Heuristic Classification: ${analysis.heuristicStatus}. Online reputation lookup unavailable (Not Configured).`,
        unresolvedLimitations: [
          'Local heuristics inspect URL structure and keywords only—passing checks does not guarantee destination safety.',
          'Online URL reputation / threat-intelligence lookup is Not Configured (Optional).',
        ],
        counts: {
          detected: analysis.triggeredSignals.length,
          protected: 1,
          verified: 0,
        },
      });
      setReportLogged(true);
    } else if (importedPayload) {
      addReportEntry({
        module: 'qr-inspector',
        moduleTitle: 'QR Intelligence Inspector',
        sourceLabel: importedPayload.hostname ?? importedPayload.payloadType,
        isDemoData: false,
        importedViaHandoff: true,
        detectedCategoriesOrSignals:
          importedPayload.triggeredSignals.length > 0
            ? importedPayload.triggeredSignals
            : [importedPayload.heuristicStatus],
        findingDetails: [
          {
            label: `Imported (${importedPayload.payloadType})`,
            maskedValue: importedPayload.hostname ?? importedPayload.contentPreview,
            rawValue: importedPayload.contentPreview,
          },
        ],
        actionsTaken: [
          'Imported from second device via validated Manual Phone Hand-off (docveil-qr-v1)',
        ],
        statuses: ['detected', 'user-confirmed', 'not-verified-unavailable'],
        verificationOutcome: `Imported Classification: ${importedPayload.heuristicStatus}. Online reputation lookup unavailable (Not Configured).`,
        unresolvedLimitations: [
          'Imported metadata reflects local heuristic checks run on the sender device; not live cloud sync.',
        ],
        counts: {
          detected: importedPayload.triggeredSignals.length,
          protected: 1,
          verified: 0,
        },
      });
      setReportLogged(true);
    }
  };

  const activeHeuristicStatus = analysis?.heuristicStatus ?? importedPayload?.heuristicStatus;

  const statusTone =
    activeHeuristicStatus === 'Caution Signal'
      ? 'caution'
      : activeHeuristicStatus === 'Needs Review'
      ? 'warning'
      : 'success';

  const currentStep: WorkflowStep = reportLogged
    ? 'report'
    : analysis || importedPayload
    ? 'review'
    : cameraTarget !== 'none'
    ? 'scan'
    : 'select';

  return (
    <div className="space-y-6">
      {/* Header & Step Bar */}
      <div className="rounded-2xl border border-[#DCE8F5] bg-white p-5 sm:p-6 shadow-xs space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="font-display text-2xl font-bold text-[#0F172A]">
                QR Intelligence Inspector
              </h1>
              {isDemoSample && <StatusBadge tone="warning" label="DEMO DATA" icon="warning" />}
              {importedPayload && (
                <StatusBadge
                  tone="info"
                  label="Imported via Manual Phone Hand-off"
                  icon="info"
                />
              )}
            </div>
            <p className="text-sm text-[#334155]">
              Decode QR codes locally with jsQR, inspect URL signals before opening anything, and
              transfer results manually between phone and laptop.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleLoadDemoSamples}
              className="min-h-[44px] inline-flex items-center gap-2 rounded-xl border border-[#FDE68A] bg-[#FFF8E5] px-4 py-2 text-sm font-semibold text-[#B45309] hover:bg-[#FEF3C7] transition-colors whitespace-nowrap shrink-0"
            >
              <FlaskConical className="w-4 h-4" aria-hidden="true" />
              <span>Demo QR Samples</span>
            </button>

            <button
              type="button"
              onClick={() => setImportPanelOpen((v) => !v)}
              aria-expanded={importPanelOpen}
              className={`min-h-[44px] inline-flex items-center gap-2 rounded-xl border px-4 py-2 text-sm font-semibold transition-colors whitespace-nowrap shrink-0 ${
                importPanelOpen
                  ? 'border-[#0EA5E9] bg-[#EAF4FF] text-[#0284C7]'
                  : 'border-[#DCE8F5] bg-white text-[#0F172A] hover:bg-[#F2F8FF]'
              }`}
            >
              <Laptop className="w-4 h-4 text-[#0284C7]" aria-hidden="true" />
              <span>Import from Phone</span>
            </button>

            {(analysis || importedPayload) && (
              <button
                type="button"
                onClick={resetWorkspace}
                className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-[#DCE8F5] bg-white px-3.5 py-2 text-sm font-medium text-[#334155] hover:bg-[#F2F8FF] transition-colors whitespace-nowrap shrink-0"
              >
                <RotateCcw className="w-4 h-4" aria-hidden="true" />
                <span>Clear Scan</span>
              </button>
            )}
          </div>
        </div>

        <StepIndicator
          currentStep={currentStep}
          steps={[
            { id: 'select', label: 'Select Input' },
            { id: 'scan', label: 'Decode QR' },
            { id: 'review', label: 'Inspect Signals' },
            { id: 'report', label: 'Report' },
          ]}
        />

        {demoMode && !showDemoSamples && (
          <div className="rounded-xl border border-[#FDE68A] bg-[#FFF8E5] px-4 py-3 text-xs sm:text-sm text-[#92400E] flex flex-wrap items-center justify-between gap-2">
            <span>
              <strong>Demo Helper Active:</strong> Open &ldquo;Demo QR Samples&rdquo; to scan
              four real locally generated QR images through jsQR.
            </span>
            <button
              type="button"
              onClick={handleLoadDemoSamples}
              className="rounded-lg bg-white border border-[#FDE68A] px-3 py-1 text-xs font-semibold text-[#B45309] hover:bg-[#FEF3C7]"
            >
              Show 4 Demo QR Codes
            </button>
          </div>
        )}
      </div>

      {/* Demo QR Gallery */}
      {showDemoSamples && (
        <section className="rounded-2xl border border-[#FDE68A] bg-[#FFFDF5] p-5 space-y-4 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-[#0F172A]">
                Synthetic Demo QR Test Cases (Decoded via Real jsQR)
              </h2>
              <p className="text-xs text-[#475569]">
                Click any sample below to feed its real QR PNG through the jsQR decoder and
                heuristic engine.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowDemoSamples(false)}
              className="rounded-lg border border-[#DCE8F5] bg-white px-3 py-1.5 text-xs font-medium text-[#475569] hover:bg-[#F2F8FF]"
            >
              Hide Samples
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {demoSamples.map((sample) => (
              <div
                key={sample.id}
                className="rounded-xl border border-[#DCE8F5] bg-white p-4 flex flex-col justify-between gap-3"
              >
                <div className="space-y-2">
                  <img
                    src={sample.dataUrl}
                    alt={`Demo QR code for ${sample.title}`}
                    className="mx-auto h-36 w-36 rounded-lg border border-[#EAF4FF] bg-white p-1"
                  />
                  <h3 className="text-sm font-bold text-[#0F172A]">{sample.title}</h3>
                  <p className="text-xs text-[#64748B]">{sample.subtitle}</p>
                </div>
                <button
                  type="button"
                  onClick={() => handleRunDemoSample(sample)}
                  className="min-h-[40px] w-full rounded-xl bg-[#0EA5E9] px-3 py-2 text-xs font-semibold text-white hover:bg-[#0284C7] transition-colors"
                >
                  Scan Sample QR
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Receiver Panel: Import from Phone (Manual Device Hand-off) */}
      {importPanelOpen && (
        <section className="rounded-2xl border border-[#BAE6FD] bg-white p-5 sm:p-6 space-y-4 shadow-xs">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#EAF4FF] pb-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-bold text-[#0F172A]">
                  Import Scan Result from Phone
                </h2>
                <StatusBadge
                  tone="info"
                  label="Manual Device Hand-off (Not Live Sync)"
                  icon="info"
                />
              </div>
              <p className="mt-1 text-xs sm:text-sm text-[#475569]">
                Opening DOCVEIL on two devices does not automatically sync data. Scan the
                phone&apos;s Transfer QR with your laptop camera, paste the Transfer Code, or upload
                the Transfer JSON file.
              </p>
            </div>
          </div>

          {importError && (
            <div
              role="alert"
              className="rounded-xl border border-[#FECACA] bg-[#FFF1F0] p-3.5 text-xs sm:text-sm text-[#991B1B] flex items-start gap-2"
            >
              <AlertTriangle className="w-4 h-4 text-[#DC2626] shrink-0 mt-0.5" aria-hidden="true" />
              <span>{importError}</span>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {/* Option 1: Webcam or Upload Transfer QR */}
            <div className="rounded-xl border border-[#DCE8F5] bg-[#F8FBFF] p-4 space-y-3">
              <h3 className="text-sm font-bold text-[#0F172A]">
                Option 1: Scan Phone&apos;s Transfer QR
              </h3>
              <p className="text-xs text-[#475569]">
                Point your laptop webcam at the Transfer QR displayed on the phone, or upload a
                screenshot of it.
              </p>
              <div className="flex flex-col gap-2">
                <button
                  type="button"
                  onClick={() =>
                    cameraTarget === 'import-handoff'
                      ? stopCamera()
                      : startCamera('import-handoff')
                  }
                  className="min-h-[42px] inline-flex items-center justify-center gap-2 rounded-xl bg-[#0EA5E9] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#0284C7]"
                >
                  {cameraTarget === 'import-handoff' ? (
                    <>
                      <CameraOff className="w-4 h-4" aria-hidden="true" />
                      <span>Stop Webcam</span>
                    </>
                  ) : (
                    <>
                      <Camera className="w-4 h-4" aria-hidden="true" />
                      <span>Start Webcam to Scan Transfer QR</span>
                    </>
                  )}
                </button>
                <input
                  ref={handoffQrUploadRef}
                  type="file"
                  accept=".jpg,.jpeg,.png,image/jpeg,image/png"
                  className="sr-only"
                  aria-label="Upload Transfer QR image"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleUploadQrImage(f, 'import-handoff');
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  onClick={() => handoffQrUploadRef.current?.click()}
                  className="min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#DCE8F5] bg-white px-3 py-2 text-xs font-semibold text-[#334155] hover:bg-[#EAF4FF]"
                >
                  <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Upload Transfer QR Image</span>
                </button>
              </div>
            </div>

            {/* Option 2: Paste Transfer Code */}
            <div className="rounded-xl border border-[#DCE8F5] bg-[#F8FBFF] p-4 space-y-2.5">
              <label
                htmlFor="transfer-code-input"
                className="block text-sm font-bold text-[#0F172A]"
              >
                Option 2: Paste Transfer Code / JSON
              </label>
              <textarea
                id="transfer-code-input"
                rows={3}
                value={importCodeInput}
                onChange={(e) => setImportCodeInput(e.target.value)}
                placeholder="Paste Base64 Transfer Code or docveil-qr-v1 JSON..."
                className="w-full rounded-xl border border-[#CBD5E1] bg-white p-2.5 font-mono-tabular text-xs text-[#0F172A] placeholder:text-[#94A3B8]"
              />
              <button
                type="button"
                onClick={() => handleImportTextPayload(importCodeInput)}
                className="min-h-[42px] w-full rounded-xl bg-[#0D9488] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#0F766E]"
              >
                Validate &amp; Import Code
              </button>
            </div>

            {/* Option 3: Upload Transfer JSON */}
            <div className="rounded-xl border border-[#DCE8F5] bg-[#F8FBFF] p-4 space-y-3">
              <h3 className="text-sm font-bold text-[#0F172A]">
                Option 3: Upload Transfer JSON File
              </h3>
              <p className="text-xs text-[#475569]">
                If you downloaded <code className="font-mono-tabular">docveil-qr-transfer.json</code>{' '}
                on the sender device, import and validate it here.
              </p>
              <input
                ref={jsonImportInputRef}
                type="file"
                accept=".json,application/json"
                className="sr-only"
                aria-label="Upload Transfer JSON file"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleJsonFileImport(f);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => jsonImportInputRef.current?.click()}
                className="min-h-[42px] w-full inline-flex items-center justify-center gap-2 rounded-xl border border-[#DCE8F5] bg-white px-3.5 py-2 text-xs font-semibold text-[#0F172A] hover:bg-[#EAF4FF]"
              >
                <FileJson className="w-4 h-4 text-[#0284C7]" aria-hidden="true" />
                <span>Select Transfer JSON</span>
              </button>
            </div>
          </div>
        </section>
      )}

      {/* Main Two-Column Inspector Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Column: Camera & Image Upload Input */}
        <section className="lg:col-span-5 rounded-2xl border border-[#DCE8F5] bg-white p-5 space-y-4 shadow-xs">
          <h2 className="text-base font-bold text-[#0F172A]">Scan or Upload a QR Code</h2>

          {/* Explicit camera buttons — NEVER requested automatically */}
          <div className="flex flex-wrap gap-2.5">
            {cameraTarget === 'none' ? (
              <button
                type="button"
                onClick={() => startCamera('inspect')}
                className="min-h-[44px] flex-1 inline-flex items-center justify-center gap-2 rounded-xl bg-[#0EA5E9] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#0284C7] transition-colors"
              >
                <Camera className="w-4 h-4" aria-hidden="true" />
                <span>Start Camera</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={stopCamera}
                className="min-h-[44px] flex-1 inline-flex items-center justify-center gap-2 rounded-xl bg-[#DC2626] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#B91C1C] transition-colors"
              >
                <CameraOff className="w-4 h-4" aria-hidden="true" />
                <span>Stop Camera</span>
              </button>
            )}

            <input
              ref={fileInputRef}
              type="file"
              accept=".jpg,.jpeg,.png,image/jpeg,image/png"
              className="sr-only"
              aria-label="Upload QR code image"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleUploadQrImage(f, 'inspect');
                e.target.value = '';
              }}
            />
            <input
              ref={cameraCaptureInputRef}
              type="file"
              accept="image/jpeg,image/png"
              capture="environment"
              className="sr-only"
              aria-label="Take photo of QR code"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleUploadQrImage(f, 'inspect');
                e.target.value = '';
              }}
            />

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="min-h-[44px] flex-1 inline-flex items-center justify-center gap-2 rounded-xl border border-[#DCE8F5] bg-[#F8FBFF] px-4 py-2.5 text-sm font-semibold text-[#0F172A] hover:bg-[#EAF4FF] transition-colors"
            >
              <Upload className="w-4 h-4 text-[#0284C7]" aria-hidden="true" />
              <span>Upload QR Image</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => cameraCaptureInputRef.current?.click()}
            className="sm:hidden min-h-[44px] w-full inline-flex items-center justify-center gap-2 rounded-xl border border-[#DCE8F5] bg-white px-4 py-2.5 text-sm font-semibold text-[#0F172A] hover:bg-[#EAF4FF]"
          >
            <Smartphone className="w-4 h-4 text-[#0D9488]" aria-hidden="true" />
            <span>Take Photo of QR (Mobile Fallback)</span>
          </button>

          {/* Active Video Feed */}
          {cameraTarget !== 'none' && (
            <div className="space-y-2">
              <div className="overflow-hidden rounded-xl border-2 border-[#0EA5E9] bg-[#F8FAFC]">
                <video
                  ref={videoRef}
                  playsInline
                  muted
                  className="w-full max-h-[300px] object-cover"
                />
              </div>
              <p className="text-xs font-medium text-[#0284C7]">
                {cameraTarget === 'inspect'
                  ? 'Camera active: hold a QR code inside the frame to decode locally...'
                  : 'Camera active: point at the phone screen Transfer QR (docveil-qr-v1)...'}
              </p>
            </div>
          )}

          {/* Camera Error + Fallback Note */}
          {cameraError && (
            <div
              role="alert"
              className="rounded-xl border border-[#FDE68A] bg-[#FFF8E5] p-4 space-y-2 text-xs sm:text-sm text-[#334155]"
            >
              <p className="font-semibold text-[#0F172A]">Camera Unavailable — Upload Fallback Ready</p>
              <p>{cameraError}</p>
            </div>
          )}

          {uploadError && (
            <div
              role="alert"
              className="rounded-xl border border-[#FECACA] bg-[#FFF1F0] p-4 text-xs sm:text-sm text-[#991B1B]"
            >
              {uploadError}
            </div>
          )}

          {/* HTTPS / Localhost Honest Note */}
          <div className="rounded-xl border border-[#BAE6FD] bg-[#E8FAFA] p-3.5 text-xs leading-relaxed text-[#334155] flex items-start gap-2.5">
            <Info className="w-4 h-4 text-[#0284C7] shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <strong className="text-[#0F172A]">Browser Camera Requirement:</strong> Live camera
              scanning requires HTTPS or <code className="font-mono-tabular">localhost</code>. A
              phone opening a laptop&apos;s local network IP (e.g.{' '}
              <code className="font-mono-tabular">192.168.x.x</code>) over HTTP is not treated as{' '}
              <code className="font-mono-tabular">localhost</code>—use{' '}
              <strong>Upload QR Image / Take Photo</strong> seamlessly instead.
            </div>
          </div>
        </section>

        {/* Right Column: Analysis Results, Heuristics & Phone-to-Laptop Hand-off */}
        <section className="lg:col-span-7 space-y-5">
          {!analysis && !importedPayload && (
            <div className="rounded-2xl border border-[#DCE8F5] bg-white p-8 text-center space-y-3 shadow-xs">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#FFF8E5] border border-[#FDE68A] text-[#B45309]">
                <QrCode className="w-6 h-6" aria-hidden="true" />
              </div>
              <h2 className="text-lg font-bold text-[#0F172A]">No QR Code Scanned Yet</h2>
              <p className="mx-auto max-w-md text-sm text-[#475569]">
                Start your camera, upload a QR image, or open <strong>Demo QR Samples</strong> to
                inspect URL signals safely without automatically opening links.
              </p>
            </div>
          )}

          {/* Imported Payload View */}
          {importedPayload && (
            <div className="rounded-2xl border border-[#BAE6FD] bg-white p-5 sm:p-6 space-y-4 shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EAF4FF] pb-3">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge
                    tone="info"
                    label="Imported via Manual Phone Hand-off"
                    icon="info"
                  />
                  <StatusBadge
                    tone={statusTone}
                    label={importedPayload.heuristicStatus}
                    icon={
                      importedPayload.heuristicStatus === 'No Obvious Signal Detected'
                        ? 'check'
                        : 'warning'
                    }
                  />
                </div>
                <span className="text-xs text-[#64748B] tabular-nums">
                  Scanned: {new Date(importedPayload.scannedAt).toLocaleString()}
                </span>
              </div>

              <div className="space-y-3">
                <div>
                  <span className="text-xs font-semibold text-[#64748B]">Content Preview</span>
                  <p className="mt-1 rounded-xl border border-[#DCE8F5] bg-[#F8FBFF] p-3 font-mono-tabular text-xs sm:text-sm text-[#0F172A] break-all">
                    {importedPayload.contentPreview}
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs sm:text-sm">
                  <div className="rounded-xl border border-[#EAF4FF] bg-[#F8FBFF] p-3">
                    <span className="text-xs text-[#64748B]">Payload Type</span>
                    <p className="mt-0.5 font-semibold text-[#0F172A]">
                      {importedPayload.payloadType}
                    </p>
                  </div>
                  <div className="rounded-xl border border-[#EAF4FF] bg-[#F8FBFF] p-3">
                    <span className="text-xs text-[#64748B]">Hostname</span>
                    <p className="mt-0.5 font-mono-tabular font-semibold text-[#0F172A]">
                      {importedPayload.hostname ?? 'N/A (Non-URL)'}
                    </p>
                  </div>
                </div>

                <div>
                  <span className="text-xs font-semibold text-[#64748B]">
                    Triggered Signals Observed on Phone
                  </span>
                  {importedPayload.triggeredSignals.length === 0 ? (
                    <p className="mt-1 text-sm text-[#0F766E]">
                      No local heuristic caution signals triggered. (Does not guarantee destination
                      safety.)
                    </p>
                  ) : (
                    <ul className="mt-1.5 list-disc pl-5 space-y-1 text-sm text-[#334155]">
                      {importedPayload.triggeredSignals.map((sig) => (
                        <li key={sig}>{sig}</li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="rounded-xl border border-[#DCE8F5] bg-[#F8FAFC] p-3 text-xs text-[#475569]">
                  Reputation Lookup: Unavailable (Not Configured — Local Heuristic Checks Only)
                </div>

                <button
                  type="button"
                  onClick={handleLogCurrentInspection}
                  className={`w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition-colors ${
                    reportLogged
                      ? 'border border-[#A7F3D0] bg-[#EAF8F0] text-[#0F766E]'
                      : 'bg-[#0D9488] text-white hover:bg-[#0F766E]'
                  }`}
                >
                  <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                  <span>
                    {reportLogged
                      ? 'Added to Report Center (Click to Log Again)'
                      : 'Add Imported Scan to Report Center'}
                  </span>
                </button>
              </div>
            </div>
          )}

          {/* Full Local Analysis View */}
          {analysis && (
            <>
              <div className="rounded-2xl border border-[#DCE8F5] bg-white p-5 sm:p-6 space-y-4 shadow-xs">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EAF4FF] pb-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge
                      tone={statusTone}
                      label={analysis.heuristicStatus}
                      icon={
                        analysis.heuristicStatus === 'Caution Signal'
                          ? 'caution'
                          : analysis.heuristicStatus === 'Needs Review'
                          ? 'warning'
                          : 'check'
                      }
                    />
                    <StatusBadge tone="info" label={analysis.payloadTypeLabel} icon="info" />
                  </div>
                  <span className="text-xs text-[#64748B]">{sourceLabel}</span>
                </div>

                {/* Exact Raw Content */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#64748B]">
                      Decoded Raw Content (Not Automatically Opened)
                    </span>
                    <button
                      type="button"
                      onClick={async () => {
                        await navigator.clipboard.writeText(analysis.rawText);
                        setCopiedUrl(true);
                        setTimeout(() => setCopiedUrl(false), 2000);
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#DCE8F5] bg-[#F8FBFF] px-2.5 py-1 text-xs font-medium text-[#334155] hover:bg-[#EAF4FF]"
                    >
                      {copiedUrl ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-[#0F766E]" aria-hidden="true" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Copy Text</span>
                        </>
                      )}
                    </button>
                  </div>
                  <p className="rounded-xl border border-[#DCE8F5] bg-[#F8FBFF] p-3 font-mono-tabular text-xs sm:text-sm text-[#0F172A] break-all">
                    {analysis.rawText}
                  </p>
                </div>

                {/* Parsed URL Anatomy */}
                {analysis.parsedUrl && (
                  <dl className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                    <div className="rounded-xl border border-[#EAF4FF] bg-[#F8FBFF] p-3">
                      <dt className="text-[#64748B] font-medium">Protocol</dt>
                      <dd className="mt-0.5 font-mono-tabular font-semibold text-[#0F172A]">
                        {analysis.parsedUrl.protocol}
                      </dd>
                    </div>
                    <div className="rounded-xl border border-[#EAF4FF] bg-[#F8FBFF] p-3">
                      <dt className="text-[#64748B] font-medium">Hostname</dt>
                      <dd className="mt-0.5 font-mono-tabular font-semibold text-[#0F172A] break-all">
                        {analysis.parsedUrl.hostname}
                      </dd>
                    </div>
                    <div className="rounded-xl border border-[#EAF4FF] bg-[#F8FBFF] p-3">
                      <dt className="text-[#64748B] font-medium">Subdomains</dt>
                      <dd className="mt-0.5 font-mono-tabular font-semibold text-[#0F172A] break-all">
                        {analysis.parsedUrl.subdomains}
                      </dd>
                    </div>
                    <div className="rounded-xl border border-[#EAF4FF] bg-[#F8FBFF] p-3">
                      <dt className="text-[#64748B] font-medium">Path &amp; Query</dt>
                      <dd className="mt-0.5 font-mono-tabular font-semibold text-[#0F172A] break-all">
                        {analysis.parsedUrl.pathname}
                        {analysis.parsedUrl.search}
                      </dd>
                    </div>
                  </dl>
                )}

                {analysis.nonUrlNotice && (
                  <div className="rounded-xl border border-[#FDE68A] bg-[#FFF8E5] p-3.5 text-xs sm:text-sm text-[#92400E]">
                    {analysis.nonUrlNotice}
                  </div>
                )}

                {analysis.heuristicStatus === 'No Obvious Signal Detected' && (
                  <div className="rounded-xl border border-[#A7F3D0] bg-[#EAF8F0] p-3.5 text-xs sm:text-sm text-[#0F766E]">
                    <strong>Honest Safety Notice:</strong> None of DOCVEIL&apos;s local URL
                    heuristic rules triggered. <strong>This does not guarantee the destination is safe.</strong>{' '}
                    HTTPS only encrypts traffic and does not verify website legitimacy.
                  </div>
                )}

                {/* Potential Risk Categories (only when triggered) */}
                {analysis.potentialRiskCategories.length > 0 && (
                  <div className="rounded-xl border border-[#FECACA] bg-[#FFF1F0] p-4 space-y-1.5">
                    <div className="flex items-center gap-2 text-xs sm:text-sm font-bold text-[#991B1B]">
                      <ShieldAlert className="w-4 h-4 text-[#DC2626]" aria-hidden="true" />
                      <span>Potential Risk Categories Based on Observed Signals</span>
                    </div>
                    <ul className="list-disc pl-5 text-xs sm:text-sm text-[#7F1D1D] space-y-0.5">
                      {analysis.potentialRiskCategories.map((cat) => (
                        <li key={cat}>{cat}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* Transparent Local Heuristic Checklist */}
                <div className="space-y-2.5">
                  <h3 className="text-sm font-bold text-[#0F172A]">
                    Local Heuristic Checks Performed ({analysis.checks.length})
                  </h3>
                  <ul className="space-y-2">
                    {analysis.checks.map((chk) => (
                      <li
                        key={chk.id}
                        className="rounded-xl border border-[#DCE8F5] bg-[#F8FBFF] p-3 flex items-start justify-between gap-3"
                      >
                        <div className="space-y-0.5">
                          <p className="text-xs sm:text-sm font-semibold text-[#0F172A]">
                            {chk.checkName}
                          </p>
                          <p className="text-xs text-[#475569]">{chk.detail}</p>
                        </div>
                        <StatusBadge
                          tone={
                            chk.outcome === 'caution'
                              ? 'caution'
                              : chk.outcome === 'warning'
                              ? 'warning'
                              : 'success'
                          }
                          label={
                            chk.outcome === 'caution'
                              ? 'Caution'
                              : chk.outcome === 'warning'
                              ? 'Review'
                              : 'Clear'
                          }
                          icon={
                            chk.outcome === 'caution'
                              ? 'caution'
                              : chk.outcome === 'warning'
                              ? 'warning'
                              : 'check'
                          }
                        />
                      </li>
                    ))}
                  </ul>
                </div>

                {/* Honest Unavailable Online Reputation Status */}
                <div className="rounded-xl border border-[#DCE8F5] bg-[#F8FAFC] p-3 text-xs text-[#475569] flex items-center justify-between gap-2 flex-wrap">
                  <span>{analysis.reputationStatus}</span>
                  <StatusBadge tone="neutral" label="Not Configured" icon="unavailable" />
                </div>

                {/* Explicit Action Buttons */}
                <div className="flex flex-wrap items-center gap-3 pt-1">
                  {analysis.parsedUrl && (
                    <button
                      type="button"
                      onClick={() => setOpenConfirmOpen(true)}
                      className="min-h-[44px] inline-flex items-center gap-2 rounded-xl border border-[#FDE68A] bg-[#FFF8E5] px-4 py-2.5 text-sm font-semibold text-[#B45309] hover:bg-[#FEF3C7] transition-colors"
                    >
                      <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
                      <span>Open Link Externally</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={handleGenerateTransferQr}
                    className="min-h-[44px] inline-flex items-center gap-2 rounded-xl bg-[#0EA5E9] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#0284C7] transition-colors"
                  >
                    <QrCode className="w-4 h-4" aria-hidden="true" />
                    <span>Send to Laptop (Transfer QR)</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleLogCurrentInspection}
                    className={`min-h-[44px] inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition-colors ${
                      reportLogged
                        ? 'border border-[#A7F3D0] bg-[#EAF8F0] text-[#0F766E]'
                        : 'bg-[#0D9488] text-white hover:bg-[#0F766E]'
                    }`}
                  >
                    <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                    <span>{reportLogged ? 'Logged to Report' : 'Add to Report Center'}</span>
                  </button>
                </div>
              </div>

              {/* Manual Phone-to-Laptop Transfer QR Output Card */}
              {transferPayload && transferQrDataUrl && (
                <div className="rounded-2xl border border-[#BAE6FD] bg-white p-5 sm:p-6 space-y-4 shadow-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-base font-bold text-[#0F172A]">
                        Transfer QR Ready for Laptop Import
                      </h3>
                      <p className="text-xs text-[#475569]">
                        Manual Device Hand-off (Not Live Sync) · Compact schema{' '}
                        <code className="font-mono-tabular">docveil-qr-v1</code>
                      </p>
                    </div>
                    <StatusBadge tone="info" label="Ready to Transfer" icon="info" />
                  </div>

                  <div className="flex flex-col sm:flex-row items-center gap-5">
                    <img
                      src={transferQrDataUrl}
                      alt="DOCVEIL Transfer QR code"
                      className="h-48 w-48 rounded-xl border border-[#DCE8F5] bg-white p-2 shrink-0"
                    />
                    <div className="space-y-3 text-xs sm:text-sm text-[#334155]">
                      <p>
                        On your laptop, open <strong>QR Inspector → Import from Phone</strong> and
                        point the laptop webcam at this QR code, or use one of the zero-camera
                        fallbacks below:
                      </p>
                      <div className="flex flex-wrap gap-2.5">
                        <button
                          type="button"
                          onClick={handleCopyTransferCode}
                          className="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl border border-[#DCE8F5] bg-[#F8FBFF] px-3.5 py-2 text-xs font-semibold text-[#0F172A] hover:bg-[#EAF4FF]"
                        >
                          {transferCodeCopied ? (
                            <>
                              <Check className="w-3.5 h-3.5 text-[#0F766E]" aria-hidden="true" />
                              <span>Transfer Code Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Copy Transfer Code</span>
                            </>
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={handleDownloadTransferJson}
                          className="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl border border-[#DCE8F5] bg-[#F8FBFF] px-3.5 py-2 text-xs font-semibold text-[#0F172A] hover:bg-[#EAF4FF]"
                        >
                          <Download className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Download Transfer JSON</span>
                        </button>
                      </div>
                      <DownloadStatusBanner result={lastDownload} />
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
        </section>
      </div>

      {/* Explicit Confirmation Modal Before Opening Any External URL */}
      <ConfirmDialog
        open={openConfirmOpen}
        title="Confirm External Link Navigation"
        description={
          analysis?.heuristicStatus === 'No Obvious Signal Detected'
            ? `DOCVEIL did not detect obvious heuristic warnings for "${analysis?.parsedUrl?.hostname}", but local heuristics cannot guarantee a website is safe. Do you want to open this link in a new tab?`
            : `DOCVEIL flagged "${analysis?.heuristicStatus}" for "${analysis?.parsedUrl?.fullUrl}". Opening untrusted links can expose you to phishing or unwanted downloads. Proceed only if you trust the source.`
        }
        confirmLabel="Open in New Tab"
        cancelLabel="Stay in DOCVEIL"
        tone={analysis?.heuristicStatus === 'Caution Signal' ? 'caution' : 'warning'}
        onCancel={() => setOpenConfirmOpen(false)}
        onConfirm={() => {
          setOpenConfirmOpen(false);
          if (analysis?.parsedUrl?.fullUrl) {
            const a = document.createElement('a');
            a.href = analysis.parsedUrl.fullUrl;
            a.target = '_blank';
            a.rel = 'noopener noreferrer';
            a.click();
          }
        }}
      />
    </div>
  );
};
