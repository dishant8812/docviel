export type ModuleId =
  | 'home'
  | 'document-shield'
  | 'metadata-shield'
  | 'qr-inspector'
  | 'report-center';

export type WorkflowStep =
  | 'select'
  | 'scan'
  | 'review'
  | 'protect'
  | 'verify'
  | 'report';

export type VerificationBadgeStatus =
  | 'detected'
  | 'user-confirmed'
  | 'protected'
  | 'verified-after-export'
  | 'not-verified-unavailable';

export type PatternCategory = 'email' | 'mobile' | 'pan' | 'twelve-digit';

export interface BoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DetectedFinding {
  id: string;
  category: PatternCategory;
  label: string;
  rawValue: string;
  maskedValue: string;
  confidence: number | null;
  bbox: BoundingBox;
  selected: boolean;
  dismissed: boolean;
}

export interface ManualRedactionBox {
  id: string;
  label: string;
  bbox: BoundingBox;
}

export interface DocumentVerificationResult {
  scannedAt: string;
  checkedCount: number;
  remainingMatchCount: number;
  remainingByCategory: Record<PatternCategory, number>;
  summaryText: string;
  disclaimer: string;
}

export type DocumentFileKind = 'txt' | 'pdf' | 'docx';

export type DocumentProtectionMode = 'highlight' | 'redact';

export interface DocumentPagePreview {
  pageIndex: number;
  width: number;
  height: number;
  imageDataUrl?: string;
  usedOcrFallback: boolean;
  text: string;
}

export interface DocumentTextSegment {
  id: string;
  pageIndex: number;
  text: string;
  kind: 'heading' | 'paragraph' | 'table-row';
}

export interface DocumentTextFinding {
  id: string;
  category: PatternCategory | 'manual';
  label: string;
  rawValue: string;
  maskedValue: string;
  pageIndex: number;
  segmentId: string;
  bbox?: BoundingBox;
  selected: boolean;
  dismissed: boolean;
  source: 'auto' | 'manual';
}

export interface ParsedDocumentData {
  kind: DocumentFileKind;
  fileName: string;
  fileSize: number;
  rawBytes: Uint8Array;
  fullText: string;
  segments: DocumentTextSegment[];
  pages: DocumentPagePreview[];
  usedOcrFallback: boolean;
  findings: DocumentTextFinding[];
  docxHtmlBlocks?: Array<{ tag: string; text: string }>;
}

export interface GeneratedDocumentOutputs {
  mode: DocumentProtectionMode;
  primaryBlob: Blob;
  primaryFilename: string;
  primaryMimeType: string;
  highlightedCopyBlob: Blob;
  highlightedCopyFilename: string;
  highlightedCopyMimeType: string;
  usedPdfFallbackForDocx: boolean;
  fallbackReason?: string;
  previewText: string;
  previewPageUrls: string[];
  verification: DocumentVerificationResult;
}

export type PhotoProtectionStyle = 'opaque' | 'blur' | 'pixelate';

export type AiEditTreatment = 'seamless-conceal' | 'studio-soften' | 'clean-matte';

export interface AiDerivativeResult {
  imageUrl: string;
  cleanPngBlob: Blob;
  model: string;
  textNote: string | null;
  ocrPatternRemainingCount: number;
  metadataFieldCountAfterStrip: number;
  createdAt: string;
}

export type MetadataCategoryStatus =
  | 'Found'
  | 'Not present'
  | 'Not readable'
  | 'Not checked';

export interface MetadataField {
  key: string;
  label: string;
  value: string;
  maskedValue?: string;
  sensitive?: boolean;
}

export interface MetadataGroup {
  id: 'gps' | 'device' | 'datetime' | 'other';
  title: string;
  status: MetadataCategoryStatus;
  riskExplanation: string;
  fields: MetadataField[];
}

export interface MetadataInspectionResult {
  groups: MetadataGroup[];
  totalFieldsFound: number;
  hasGps: boolean;
  rawGps?: {
    latitude: number;
    longitude: number;
    altitude?: number;
  };
  maskedGpsSummary?: string;
}

export type QrPayloadType =
  | 'web-url'
  | 'payment-uri'
  | 'wifi-config'
  | 'contact-action'
  | 'plain-text'
  | 'malformed';

export type QrHeuristicStatus =
  | 'Caution Signal'
  | 'Needs Review'
  | 'No Obvious Signal Detected';

export interface QrHeuristicCheck {
  id: string;
  checkName: string;
  outcome: 'clear' | 'warning' | 'caution';
  detail: string;
}

export interface ParsedUrlDetails {
  fullUrl: string;
  protocol: string;
  hostname: string;
  subdomains: string;
  pathname: string;
  search: string;
}

export interface QrAnalysisResult {
  rawText: string;
  payloadType: QrPayloadType;
  payloadTypeLabel: string;
  parsedUrl: ParsedUrlDetails | null;
  heuristicStatus: QrHeuristicStatus;
  checks: QrHeuristicCheck[];
  triggeredSignals: string[];
  potentialRiskCategories: string[];
  nonUrlNotice: string | null;
  reputationStatus: string;
}

export interface QrTransferPayloadV1 {
  schema: 'docveil-qr-v1';
  scannedAt: string;
  payloadType: QrPayloadType;
  contentPreview: string;
  hostname: string | null;
  heuristicStatus: QrHeuristicStatus;
  triggeredSignals: string[];
}

export interface ReportFindingDetail {
  label: string;
  maskedValue: string;
  rawValue?: string;
}

export interface ReportEntry {
  id: string;
  createdAt: string;
  module: 'document-shield' | 'metadata-shield' | 'qr-inspector';
  moduleTitle: string;
  sourceLabel: string;
  isDemoData: boolean;
  importedViaHandoff?: boolean;
  detectedCategoriesOrSignals: string[];
  findingDetails: ReportFindingDetail[];
  actionsTaken: string[];
  statuses: VerificationBadgeStatus[];
  verificationOutcome: string;
  unresolvedLimitations: string[];
  counts: {
    detected: number;
    protected: number;
    verified: number;
  };
}

export interface GmailDeliveryRecord {
  status: 'idle' | 'sending' | 'sent' | 'error';
  timestamp?: string;
  recipient?: string;
  exportType?: string;
  messageId?: string;
  errorMessage?: string;
}
