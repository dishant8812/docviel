import type { BoundingBox, DetectedFinding, PatternCategory } from '../types/docveil';

export interface OcrWordInput {
  text: string;
  confidence: number;
  bbox: {
    x0: number;
    y0: number;
    x1: number;
    y1: number;
  };
}

export interface OcrLineInput {
  text: string;
  confidence: number;
  words: OcrWordInput[];
}

export interface RawPatternMatch {
  category: PatternCategory;
  label: string;
  value: string;
  start: number;
  end: number;
}

export const PATTERN_CATEGORY_LABELS: Record<PatternCategory, string> = {
  email: 'Possible email',
  mobile: 'Mobile-number pattern',
  pan: 'PAN-format pattern',
  'twelve-digit': '12-digit number pattern',
};

const EMAIL_REGEX = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const PAN_REGEX = /\b[A-Z]{5}[0-9]{4}[A-Z]\b/g;
const TWELVE_DIGIT_REGEX = /(?<!\d)(?:\d{4}[\s-]?\d{4}[\s-]?\d{4})(?!\d)/g;
const MOBILE_REGEX = /(?<!\d)(?:\+?91[\s-]?)?[6-9]\d{2}[\s-]?\d{2,3}[\s-]?\d{4,5}(?!\d)/g;

export function maskSensitiveValue(category: PatternCategory, rawValue: string): string {
  const trimmed = rawValue.trim();
  if (category === 'email') {
    const atIndex = trimmed.indexOf('@');
    if (atIndex <= 0) return '***@***';
    const local = trimmed.slice(0, atIndex);
    const domain = trimmed.slice(atIndex + 1);
    const maskedLocal =
      local.length <= 2 ? `${local[0] ?? '*'}*` : `${local.slice(0, 2)}${'*'.repeat(Math.min(5, local.length - 2))}`;
    const dotIndex = domain.lastIndexOf('.');
    if (dotIndex <= 1) return `${maskedLocal}@***`;
    const domainHead = domain.slice(0, 1);
    const tld = domain.slice(dotIndex);
    return `${maskedLocal}@${domainHead}***${tld}`;
  }

  if (category === 'mobile') {
    const digits = trimmed.replace(/\D/g, '');
    const lastTwo = digits.slice(-2);
    const prefix = trimmed.startsWith('+') || digits.length === 12 ? '+91 ' : '';
    return `${prefix}********${lastTwo}`;
  }

  if (category === 'pan') {
    if (trimmed.length < 4) return '**********';
    return `${trimmed.slice(0, 2)}******${trimmed.slice(-2)}`;
  }

  const digits = trimmed.replace(/\D/g, '');
  const lastFour = digits.slice(-4);
  return `**** **** ${lastFour}`;
}

function rangesOverlap(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart < bEnd && bStart < aEnd;
}

export function detectPatternsInText(text: string): RawPatternMatch[] {
  const matches: RawPatternMatch[] = [];

  // 1. Emails
  for (const m of text.matchAll(EMAIL_REGEX)) {
    if (m.index === undefined) continue;
    matches.push({
      category: 'email',
      label: PATTERN_CATEGORY_LABELS.email,
      value: m[0],
      start: m.index,
      end: m.index + m[0].length,
    });
  }

  // 2. PAN-format (strict 5 letters + 4 digits + 1 letter)
  for (const m of text.matchAll(PAN_REGEX)) {
    if (m.index === undefined) continue;
    const start = m.index;
    const end = start + m[0].length;
    if (matches.some((existing) => rangesOverlap(start, end, existing.start, existing.end))) {
      continue;
    }
    matches.push({
      category: 'pan',
      label: PATTERN_CATEGORY_LABELS.pan,
      value: m[0],
      start,
      end,
    });
  }

  // 3. 12-digit numbers (check before 10-digit mobile so 12-digit IDs aren't split into 10-digit mobiles,
  // unless prefixed by +91 which makes a 12-digit string with country code!)
  for (const m of text.matchAll(TWELVE_DIGIT_REGEX)) {
    if (m.index === undefined) continue;
    const start = m.index;
    const end = start + m[0].length;
    const digitsOnly = m[0].replace(/\D/g, '');
    if (digitsOnly.length !== 12) continue;
    // Check if immediately preceded by '+' (e.g. +919876543210) -> treat as mobile instead
    const charBefore = start > 0 ? text[start - 1] : '';
    if (charBefore === '+' && digitsOnly.startsWith('91') && /^[6-9]/.test(digitsOnly.slice(2))) {
      continue;
    }
    if (matches.some((existing) => rangesOverlap(start, end, existing.start, existing.end))) {
      continue;
    }
    matches.push({
      category: 'twelve-digit',
      label: PATTERN_CATEGORY_LABELS['twelve-digit'],
      value: m[0],
      start,
      end,
    });
  }

  // 4. Indian mobile-number patterns
  for (const m of text.matchAll(MOBILE_REGEX)) {
    if (m.index === undefined) continue;
    const start = m.index;
    const end = start + m[0].length;
    const digitsOnly = m[0].replace(/\D/g, '');
    const isTenDigit = digitsOnly.length === 10 && /^[6-9]/.test(digitsOnly);
    const isWith91 =
      digitsOnly.length === 12 &&
      digitsOnly.startsWith('91') &&
      /^[6-9]/.test(digitsOnly.slice(2));
    if (!isTenDigit && !isWith91) continue;
    if (matches.some((existing) => rangesOverlap(start, end, existing.start, existing.end))) {
      continue;
    }
    matches.push({
      category: 'mobile',
      label: PATTERN_CATEGORY_LABELS.mobile,
      value: m[0],
      start,
      end,
    });
  }

  return matches.sort((a, b) => a.start - b.start);
}

function mergeBboxes(boxes: OcrWordInput['bbox'][], padding = 6): BoundingBox {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const b of boxes) {
    if (b.x0 < minX) minX = b.x0;
    if (b.y0 < minY) minY = b.y0;
    if (b.x1 > maxX) maxX = b.x1;
    if (b.y1 > maxY) maxY = b.y1;
  }
  return {
    x: Math.max(0, Math.round(minX - padding)),
    y: Math.max(0, Math.round(minY - padding)),
    width: Math.max(8, Math.round(maxX - minX + padding * 2)),
    height: Math.max(8, Math.round(maxY - minY + padding * 2)),
  };
}

export function detectPatternsInOcrLines(
  lines: OcrLineInput[],
  imageDimensions: { width: number; height: number }
): DetectedFinding[] {
  const findings: DetectedFinding[] = [];
  let counter = 1;

  for (const line of lines) {
    const words = (line.words || []).filter((w) => w.text && w.text.trim().length > 0);
    if (words.length === 0) continue;

    // Build reconstructed line text with exact character span mapping to each OCR word
    let assembled = '';
    const wordSpans: Array<{ word: OcrWordInput; start: number; end: number }> = [];

    for (let i = 0; i < words.length; i++) {
      const wText = words[i].text.trim();
      if (i > 0) assembled += ' ';
      const start = assembled.length;
      assembled += wText;
      const end = assembled.length;
      wordSpans.push({ word: words[i], start, end });
    }

    const rawMatches = detectPatternsInText(assembled);

    for (const match of rawMatches) {
      const overlappedWords = wordSpans.filter((span) =>
        rangesOverlap(match.start, match.end, span.start, span.end)
      );

      if (overlappedWords.length === 0) continue;

      const mergedBox = mergeBboxes(overlappedWords.map((s) => s.word.bbox), 6);
      // Clamp to image bounds
      const clampedBox: BoundingBox = {
        x: Math.max(0, Math.min(mergedBox.x, imageDimensions.width - 4)),
        y: Math.max(0, Math.min(mergedBox.y, imageDimensions.height - 4)),
        width: Math.min(mergedBox.width, imageDimensions.width - mergedBox.x),
        height: Math.min(mergedBox.height, imageDimensions.height - mergedBox.y),
      };

      const avgConfidence =
        overlappedWords.reduce((sum, s) => sum + (s.word.confidence ?? 0), 0) /
        overlappedWords.length;

      findings.push({
        id: `finding-${counter++}`,
        category: match.category,
        label: match.label,
        rawValue: match.value,
        maskedValue: maskSensitiveValue(match.category, match.value),
        confidence: Math.round(avgConfidence),
        bbox: clampedBox,
        selected: true,
        dismissed: false,
      });
    }
  }

  return findings;
}

export function extractOcrLinesFromTesseractData(data: {
  blocks?: Array<{
    paragraphs?: Array<{
      lines?: Array<{
        text: string;
        confidence: number;
        words?: Array<{
          text: string;
          confidence: number;
          bbox: { x0: number; y0: number; x1: number; y1: number };
        }>;
      }>;
    }>;
  }> | null;
}): OcrLineInput[] {
  const lines: OcrLineInput[] = [];
  if (!data.blocks) return lines;
  for (const block of data.blocks) {
    for (const paragraph of block.paragraphs || []) {
      for (const line of paragraph.lines || []) {
        lines.push({
          text: line.text,
          confidence: line.confidence,
          words: line.words || [],
        });
      }
    }
  }
  return lines;
}
