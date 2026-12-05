import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { PDFDocument } from 'pdf-lib';
import mammoth from 'mammoth';
import { createWorker, type Worker as TesseractWorker } from 'tesseract.js';
import type {
  BoundingBox,
  DocumentPagePreview,
  DocumentProtectionMode,
  DocumentTextFinding,
  DocumentTextSegment,
  DocumentVerificationResult,
  GeneratedDocumentOutputs,
  ManualRedactionBox,
  ParsedDocumentData,
  PatternCategory,
} from '../types/docveil';
import {
  detectPatternsInOcrLines,
  detectPatternsInText,
  extractOcrLinesFromTesseractData,
  maskSensitiveValue,
} from './patternDetection';
import { applyTextProtection, processDocxZipModification } from './documentLogic';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

const VERIFICATION_DISCLAIMER =
  'Verification re-checks the exported document using local text extraction and/or automated OCR for supported pattern formats (emails, Indian mobile numbers, PAN-format, 12-digit numbers). It does not guarantee detection of handwritten notes, complex graphics, or custom personal identifiers.';

function createEmptyCategoryCounts(): Record<PatternCategory, number> {
  return {
    email: 0,
    mobile: 0,
    pan: 0,
    'twelve-digit': 0,
  };
}

function splitParagraphSegments(
  text: string,
  pageIndex = 0
): DocumentTextSegment[] {
  const rawLines = text
    .split(/\r?\n/)
    .map((l) => l.trimEnd());
  const segments: DocumentTextSegment[] = [];
  rawLines.forEach((line, idx) => {
    if (line.trim().length > 0) {
      segments.push({
        id: `seg-p${pageIndex}-${idx + 1}`,
        pageIndex,
        text: line,
        kind: 'paragraph',
      });
    }
  });
  return segments;
}

function parseDocxHtmlToBlocks(html: string): Array<{ tag: string; text: string }> {
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, 'text/html');
  const blocks: Array<{ tag: string; text: string }> = [];

  const elements = doc.body.querySelectorAll('h1,h2,h3,h4,p,li,tr');
  elements.forEach((el) => {
    const tag = el.tagName.toLowerCase();
    // Skip <p> nested inside <li> or <tr> to avoid duplicate lines
    if (tag === 'p' && (el.closest('li') || el.closest('tr'))) return;
    if (tag === 'tr') {
      const cells = Array.from(el.querySelectorAll('th,td'))
        .map((c) => (c.textContent ?? '').trim())
        .filter(Boolean);
      if (cells.length > 0) {
        blocks.push({ tag: 'tr', text: cells.join(' | ') });
      }
      return;
    }
    const text = (el.textContent ?? '').trim();
    if (text.length > 0) {
      blocks.push({ tag, text });
    }
  });

  return blocks;
}

interface PdfTextBoxItem {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

function groupPdfTextItemsIntoLines(items: PdfTextBoxItem[]): PdfTextBoxItem[][] {
  const sorted = [...items]
    .filter((i) => i.str.trim().length > 0)
    .sort((a, b) => {
      if (Math.abs(a.y - b.y) > 8) return a.y - b.y;
      return a.x - b.x;
    });

  const lines: PdfTextBoxItem[][] = [];
  for (const item of sorted) {
    const lastLine = lines[lines.length - 1];
    if (lastLine && Math.abs(lastLine[0].y - item.y) <= Math.max(8, item.height * 0.65)) {
      lastLine.push(item);
    } else {
      lines.push([item]);
    }
  }

  for (const line of lines) {
    line.sort((a, b) => a.x - b.x);
  }
  return lines;
}

function findBoxesInPdfLine(
  lineItems: PdfTextBoxItem[],
  startChar: number,
  endChar: number,
  assembledSpans: Array<{ item: PdfTextBoxItem; start: number; end: number }>
): BoundingBox | undefined {
  const overlapped = assembledSpans.filter(
    (sp) => startChar < sp.end && sp.start < endChar
  );
  if (overlapped.length === 0) return undefined;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const { item, start, end } of overlapped) {
    const itemLen = Math.max(1, item.str.length);
    const localStartRatio = Math.max(0, (startChar - start) / itemLen);
    const localEndRatio = Math.min(1, (endChar - start) / itemLen);
    const x0 = item.x + item.width * localStartRatio;
    const x1 = item.x + item.width * localEndRatio;
    minX = Math.min(minX, x0);
    maxX = Math.max(maxX, x1);
    minY = Math.min(minY, item.y);
    maxY = Math.max(maxY, item.y + item.height);
  }

  // Add subtle padding so redaction bars cleanly cover ascenders/descenders
  const padX = 5;
  const padY = 4;
  return {
    x: Math.max(0, Math.round(minX - padX)),
    y: Math.max(0, Math.round(minY - padY)),
    width: Math.max(12, Math.round(maxX - minX + padX * 2)),
    height: Math.max(14, Math.round(maxY - minY + padY * 2)),
  };
}

export async function parseDocumentFile(
  file: File,
  kind: 'txt' | 'pdf' | 'docx',
  onProgress?: (pct: number, status: string) => void
): Promise<ParsedDocumentData> {
  const arrayBuffer = await file.arrayBuffer();
  const rawBytes = new Uint8Array(arrayBuffer);

  if (kind === 'txt') {
    onProgress?.(35, 'Reading plain text document locally...');
    const text = new TextDecoder('utf-8').decode(rawBytes);
    const segments = splitParagraphSegments(text, 0);
    const findings: DocumentTextFinding[] = [];
    let counter = 1;

    for (const seg of segments) {
      const matches = detectPatternsInText(seg.text);
      for (const m of matches) {
        findings.push({
          id: `doc-finding-${counter++}`,
          category: m.category,
          label: m.label,
          rawValue: m.value,
          maskedValue: maskSensitiveValue(m.category, m.value),
          pageIndex: 0,
          segmentId: seg.id,
          selected: true,
          dismissed: false,
          source: 'auto',
        });
      }
    }

    onProgress?.(100, 'Plain text scan complete.');
    return {
      kind: 'txt',
      fileName: file.name,
      fileSize: file.size,
      rawBytes,
      fullText: text,
      segments,
      pages: [
        {
          pageIndex: 0,
          width: 800,
          height: 1000,
          usedOcrFallback: false,
          text,
        },
      ],
      usedOcrFallback: false,
      findings,
    };
  }

  if (kind === 'docx') {
    onProgress?.(30, 'Extracting Microsoft Word DOCX structure locally...');
    const [rawRes, htmlRes] = await Promise.all([
      mammoth.extractRawText({ arrayBuffer }),
      mammoth.convertToHtml({ arrayBuffer }),
    ]);

    const blocks = parseDocxHtmlToBlocks(htmlRes.value || '');
    const fullText = rawRes.value || blocks.map((b) => b.text).join('\n');
    const segments: DocumentTextSegment[] = (
      blocks.length > 0
        ? blocks.map((b, idx) => ({
            id: `seg-docx-${idx + 1}`,
            pageIndex: 0,
            text: b.text,
            kind: b.tag.startsWith('h')
              ? ('heading' as const)
              : b.tag === 'tr'
              ? ('table-row' as const)
              : ('paragraph' as const),
          }))
        : splitParagraphSegments(fullText, 0)
    );

    const findings: DocumentTextFinding[] = [];
    let counter = 1;
    for (const seg of segments) {
      const matches = detectPatternsInText(seg.text);
      for (const m of matches) {
        findings.push({
          id: `doc-finding-${counter++}`,
          category: m.category,
          label: m.label,
          rawValue: m.value,
          maskedValue: maskSensitiveValue(m.category, m.value),
          pageIndex: 0,
          segmentId: seg.id,
          selected: true,
          dismissed: false,
          source: 'auto',
        });
      }
    }

    onProgress?.(100, 'Word DOCX inspection complete.');
    return {
      kind: 'docx',
      fileName: file.name,
      fileSize: file.size,
      rawBytes,
      fullText,
      segments,
      pages: [
        {
          pageIndex: 0,
          width: 800,
          height: 1000,
          usedOcrFallback: false,
          text: fullText,
        },
      ],
      usedOcrFallback: false,
      findings,
      docxHtmlBlocks: blocks,
    };
  }

  // PDF parsing (searchable PDF + Tesseract OCR fallback for scanned PDF pages)
  onProgress?.(12, 'Loading PDF document locally with PDF.js...');
  const loadingTask = pdfjsLib.getDocument({ data: rawBytes.slice() });
  const pdf = await loadingTask.promise;
  const numPages = pdf.numPages;

  const pages: DocumentPagePreview[] = [];
  const segments: DocumentTextSegment[] = [];
  const findings: DocumentTextFinding[] = [];
  let usedOcrFallback = false;
  let counter = 1;
  let ocrWorker: TesseractWorker | null = null;

  try {
    for (let pageNum = 1; pageNum <= numPages; pageNum++) {
      const pageIndex = pageNum - 1;
      onProgress?.(
        Math.min(88, Math.round((pageNum / numPages) * 80)),
        `Rendering & inspecting PDF page ${pageNum} of ${numPages}...`
      );

      const page = await pdf.getPage(pageNum);
      const viewport = page.getViewport({ scale: 1.8 });

      const canvas = document.createElement('canvas');
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new Error('Could not initialize Canvas context for PDF rendering.');
      }

      await page.render({ canvas, canvasContext: ctx, viewport }).promise;
      const imageDataUrl = canvas.toDataURL('image/png');

      const textContent = await page.getTextContent();
      const boxItems: PdfTextBoxItem[] = [];
      for (const rawItem of textContent.items) {
        if (!('str' in rawItem) || !rawItem.str || rawItem.str.trim().length === 0) continue;
        const tx = pdfjsLib.Util.transform(viewport.transform, rawItem.transform);
        const fontHeight = Math.max(10, Math.hypot(tx[2], tx[3]) || (rawItem.height * viewport.scale) || 16);
        const width = Math.max(4, rawItem.width * viewport.scale);
        const x = tx[4];
        const y = tx[5] - fontHeight * 0.85;
        boxItems.push({
          str: rawItem.str,
          x,
          y,
          width,
          height: fontHeight * 1.15,
        });
      }

      const lines = groupPdfTextItemsIntoLines(boxItems);
      const extractedText = lines
        .map((l) => l.map((i) => i.str).join(' '))
        .join('\n')
        .trim();

      const nonWsChars = extractedText.replace(/\s+/g, '').length;

      if (nonWsChars >= 15) {
        // Searchable PDF text layer
        lines.forEach((lineItems, lineIdx) => {
          let assembled = '';
          const spans: Array<{ item: PdfTextBoxItem; start: number; end: number }> = [];
          for (let i = 0; i < lineItems.length; i++) {
            const txt = lineItems[i].str;
            if (i > 0 && !assembled.endsWith(' ') && !txt.startsWith(' ')) {
              assembled += ' ';
            }
            const start = assembled.length;
            assembled += txt;
            const end = assembled.length;
            spans.push({ item: lineItems[i], start, end });
          }

          const segId = `seg-pdf-p${pageIndex}-l${lineIdx + 1}`;
          segments.push({
            id: segId,
            pageIndex,
            text: assembled,
            kind: 'paragraph',
          });

          const matches = detectPatternsInText(assembled);
          for (const m of matches) {
            const bbox = findBoxesInPdfLine(lineItems, m.start, m.end, spans);
            findings.push({
              id: `doc-finding-${counter++}`,
              category: m.category,
              label: m.label,
              rawValue: m.value,
              maskedValue: maskSensitiveValue(m.category, m.value),
              pageIndex,
              segmentId: segId,
              bbox,
              selected: true,
              dismissed: false,
              source: 'auto',
            });
          }
        });

        pages.push({
          pageIndex,
          width: canvas.width,
          height: canvas.height,
          imageDataUrl,
          usedOcrFallback: false,
          text: extractedText,
        });
      } else {
        // Scanned PDF fallback -> Tesseract.js OCR on rendered page
        usedOcrFallback = true;
        onProgress?.(
          Math.min(92, Math.round((pageNum / numPages) * 85)),
          `Scanned PDF page ${pageNum} detected — running local OCR fallback...`
        );
        if (!ocrWorker) {
          ocrWorker = await createWorker('eng', 1);
        }
        const ocrRes = await ocrWorker.recognize(canvas, {}, { text: true, blocks: true });
        const ocrLines = extractOcrLinesFromTesseractData(ocrRes.data);
        const pageOcrText = ocrLines.map((l) => l.text).join('\n').trim();
        const ocrFindings = detectPatternsInOcrLines(ocrLines, {
          width: canvas.width,
          height: canvas.height,
        });

        ocrLines.forEach((l, lineIdx) => {
          if (l.text.trim()) {
            segments.push({
              id: `seg-pdf-ocr-p${pageIndex}-l${lineIdx + 1}`,
              pageIndex,
              text: l.text.trim(),
              kind: 'paragraph',
            });
          }
        });

        for (const ofind of ocrFindings) {
          findings.push({
            id: `doc-finding-${counter++}`,
            category: ofind.category,
            label: ofind.label,
            rawValue: ofind.rawValue,
            maskedValue: ofind.maskedValue,
            pageIndex,
            segmentId: `seg-pdf-ocr-p${pageIndex}`,
            bbox: ofind.bbox,
            selected: true,
            dismissed: false,
            source: 'auto',
          });
        }

        pages.push({
          pageIndex,
          width: canvas.width,
          height: canvas.height,
          imageDataUrl,
          usedOcrFallback: true,
          text: pageOcrText,
        });
      }
    }
  } finally {
    if (ocrWorker) {
      try {
        await ocrWorker.terminate();
      } catch {
        // Ignore OCR worker cleanup errors
      }
    }
  }

  onProgress?.(100, 'PDF document analysis complete.');
  return {
    kind: 'pdf',
    fileName: file.name,
    fileSize: file.size,
    rawBytes,
    fullText: pages.map((p) => p.text).join('\n\n'),
    segments,
    pages,
    usedOcrFallback,
    findings,
  };
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let current = '';

  for (const w of words) {
    const candidate = current ? `${current} ${w}` : w;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = w;
    }
  }
  if (current) lines.push(current);
  return lines.length > 0 ? lines : [''];
}

async function renderTextLinesToFlattenedPdf(
  lines: string[],
  mode: DocumentProtectionMode,
  highlightTerms: string[]
): Promise<{ blob: Blob; pageUrls: string[] }> {
  const pageWidth = 1100;
  const pageHeight = 1480;
  const marginX = 72;
  const marginY = 80;
  const lineHeight = 30;
  const maxWidth = pageWidth - marginX * 2;

  const pageCanvases: HTMLCanvasElement[] = [];
  const createPage = () => {
    const c = document.createElement('canvas');
    c.width = pageWidth;
    c.height = pageHeight;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, pageWidth, pageHeight);
    ctx.font = '20px Arial, Helvetica, sans-serif';
    ctx.fillStyle = '#0F172A';
    return { c, ctx, y: marginY };
  };

  let current = createPage();
  pageCanvases.push(current.c);

  const uniqueHighlight = Array.from(
    new Set(highlightTerms.map((t) => t.trim()).filter(Boolean))
  ).sort((a, b) => b.length - a.length);

  for (const paragraph of lines) {
    const wrapped = wrapTextLines(current.ctx, paragraph, maxWidth);
    for (const line of wrapped) {
      if (current.y + lineHeight > pageHeight - marginY) {
        current = createPage();
        pageCanvases.push(current.c);
      }

      if (mode === 'highlight' && uniqueHighlight.length > 0) {
        // Highlight matched substrings behind text
        for (const term of uniqueHighlight) {
          let searchIdx = 0;
          while (true) {
            const idx = line.indexOf(term, searchIdx);
            if (idx === -1) break;
            const prefixW = current.ctx.measureText(line.slice(0, idx)).width;
            const termW = current.ctx.measureText(term).width;
            current.ctx.fillStyle = 'rgba(250, 204, 21, 0.55)';
            current.ctx.fillRect(marginX + prefixW - 2, current.y - 20, termW + 4, 26);
            searchIdx = idx + term.length;
          }
        }
      }

      current.ctx.fillStyle = '#0F172A';
      current.ctx.fillText(line, marginX, current.y);
      current.y += lineHeight;
    }
    current.y += 10;
  }

  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle('');
  pdfDoc.setAuthor('');
  pdfDoc.setCreator('DOCVEIL Local Privacy Protection');
  pdfDoc.setProducer('DOCVEIL');

  const pageUrls: string[] = [];
  for (const c of pageCanvases) {
    const dataUrl = c.toDataURL('image/png');
    pageUrls.push(dataUrl);
    const base64 = dataUrl.split(',')[1];
    const bin = Uint8Array.from(atob(base64), (ch) => ch.charCodeAt(0));
    const pngImg = await pdfDoc.embedPng(bin);
    const pdfPage = pdfDoc.addPage([pageWidth, pageHeight]);
    pdfPage.drawImage(pngImg, { x: 0, y: 0, width: pageWidth, height: pageHeight });
  }

  const pdfBytes = await pdfDoc.save();
  return {
    blob: new Blob([pdfBytes.slice()], { type: 'application/pdf' }),
    pageUrls,
  };
}

async function renderPdfPagesWithBoxes(
  pages: DocumentPagePreview[],
  boxesByPage: Map<number, BoundingBox[]>,
  mode: DocumentProtectionMode
): Promise<{ blob: Blob; pageUrls: string[] }> {
  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle('');
  pdfDoc.setAuthor('');
  pdfDoc.setCreator('DOCVEIL Local Privacy Protection');
  pdfDoc.setProducer('DOCVEIL');

  const pageUrls: string[] = [];

  for (const page of pages) {
    if (!page.imageDataUrl) continue;
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error('Failed to decode rendered PDF page image.'));
      i.src = page.imageDataUrl!;
    });

    const canvas = document.createElement('canvas');
    canvas.width = page.width;
    canvas.height = page.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D unavailable while building protected PDF.');
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

    const boxes = boxesByPage.get(page.pageIndex) ?? [];
    for (const box of boxes) {
      if (mode === 'redact') {
        ctx.fillStyle = '#0F172A';
        ctx.fillRect(box.x, box.y, box.width, box.height);
      } else {
        ctx.fillStyle = 'rgba(250, 204, 21, 0.42)';
        ctx.fillRect(box.x, box.y, box.width, box.height);
        ctx.strokeStyle = '#D97706';
        ctx.lineWidth = 2;
        ctx.strokeRect(box.x, box.y, box.width, box.height);
      }
    }

    const outDataUrl = canvas.toDataURL('image/png');
    pageUrls.push(outDataUrl);
    const pngBase64 = outDataUrl.split(',')[1];
    const pngBytes = Uint8Array.from(atob(pngBase64), (ch) => ch.charCodeAt(0));
    const embedded = await pdfDoc.embedPng(pngBytes);
    const pdfPage = pdfDoc.addPage([canvas.width, canvas.height]);
    pdfPage.drawImage(embedded, {
      x: 0,
      y: 0,
      width: canvas.width,
      height: canvas.height,
    });
  }

  const outBytes = await pdfDoc.save();
  return {
    blob: new Blob([outBytes.slice()], { type: 'application/pdf' }),
    pageUrls,
  };
}

async function verifyRedactedPdfBytes(
  pdfBytes: Uint8Array,
  checkedCount: number
): Promise<DocumentVerificationResult> {
  const remainingByCategory = createEmptyCategoryCounts();
  let remainingMatchCount = 0;

  try {
    const task = pdfjsLib.getDocument({ data: pdfBytes.slice() });
    const pdf = await task.promise;
    const ocrWorker = await createWorker('eng', 1);
    try {
      for (let p = 1; p <= pdf.numPages; p++) {
        const page = await pdf.getPage(p);
        const textContent = await page.getTextContent();
        const rawStr = textContent.items
          .map((i) => ('str' in i ? i.str : ''))
          .join(' ')
          .trim();

        for (const m of detectPatternsInText(rawStr)) {
          remainingByCategory[m.category] += 1;
          remainingMatchCount += 1;
        }

        const viewport = page.getViewport({ scale: 1.5 });
        const c = document.createElement('canvas');
        c.width = Math.round(viewport.width);
        c.height = Math.round(viewport.height);
        const ctx = c.getContext('2d');
        if (ctx) {
          await page.render({ canvas: c, canvasContext: ctx, viewport }).promise;
          const ocrRes = await ocrWorker.recognize(c, {}, { text: true, blocks: true });
          const lines = extractOcrLinesFromTesseractData(ocrRes.data);
          const found = detectPatternsInOcrLines(lines, {
            width: c.width,
            height: c.height,
          });
          for (const f of found) {
            remainingByCategory[f.category] += 1;
            remainingMatchCount += 1;
          }
        }
      }
    } finally {
      await ocrWorker.terminate();
    }

    return {
      scannedAt: new Date().toISOString(),
      checkedCount,
      remainingMatchCount,
      remainingByCategory,
      summaryText:
        remainingMatchCount === 0
          ? `0 of ${checkedCount} selected supported pattern(s) remained readable across the flattened PDF text layer and OCR re-scan.`
          : `${remainingMatchCount} supported pattern(s) remained detectable on PDF verification re-scan — widen manual redaction boxes or add missing phrases and re-export.`,
      disclaimer: VERIFICATION_DISCLAIMER,
    };
  } catch {
    return {
      scannedAt: new Date().toISOString(),
      checkedCount,
      remainingMatchCount: -1,
      remainingByCategory,
      summaryText:
        'Flattened PDF was generated, but automated post-export OCR re-scan could not complete in this session.',
      disclaimer: VERIFICATION_DISCLAIMER,
    };
  }
}

function buildTextVerification(
  text: string,
  selectedManualTerms: string[],
  checkedCount: number
): DocumentVerificationResult {
  const remainingByCategory = createEmptyCategoryCounts();
  const autoRemaining = detectPatternsInText(text);
  for (const m of autoRemaining) {
    remainingByCategory[m.category] += 1;
  }
  const manualRemaining = selectedManualTerms.filter(
    (term) => term.trim().length > 0 && text.includes(term.trim())
  );
  const remainingTotal = autoRemaining.length + manualRemaining.length;

  return {
    scannedAt: new Date().toISOString(),
    checkedCount,
    remainingMatchCount: remainingTotal,
    remainingByCategory,
    summaryText:
      remainingTotal === 0
        ? `0 of ${checkedCount} selected pattern(s) / sensitive term(s) remained detectable in the exported document.`
        : `${remainingTotal} supported pattern(s) or selected term(s) still appeared in the exported text — review unselected items or fallback options.`,
    disclaimer: VERIFICATION_DISCLAIMER,
  };
}

export async function generateProtectedDocumentExport(params: {
  parsedDoc: ParsedDocumentData;
  selectedFindings: DocumentTextFinding[];
  manualPdfBoxes: Record<number, ManualRedactionBox[]>;
  mode: DocumentProtectionMode;
}): Promise<GeneratedDocumentOutputs> {
  const { parsedDoc, selectedFindings, manualPdfBoxes, mode } = params;
  const baseName = parsedDoc.fileName.replace(/\.[^.]+$/, '') || 'document';
  const terms = selectedFindings.map((f) => f.rawValue);
  const manualTerms = selectedFindings
    .filter((f) => f.source === 'manual')
    .map((f) => f.rawValue);

  if (parsedDoc.kind === 'txt') {
    const redactedRes = applyTextProtection(parsedDoc.fullText, terms, 'redact');
    const highlightedRes = applyTextProtection(parsedDoc.fullText, terms, 'highlight');

    const redactedBlob = new Blob([redactedRes.outputText], {
      type: 'text/plain;charset=utf-8',
    });
    const highlightedBlob = new Blob([highlightedRes.outputText], {
      type: 'text/plain;charset=utf-8',
    });

    const primaryBlob = mode === 'redact' ? redactedBlob : highlightedBlob;
    const primaryFilename =
      mode === 'redact'
        ? `docveil-protected-${baseName}.txt`
        : `docveil-highlighted-${baseName}.txt`;

    const verification =
      mode === 'redact'
        ? buildTextVerification(redactedRes.outputText, manualTerms, selectedFindings.length)
        : {
            scannedAt: new Date().toISOString(),
            checkedCount: selectedFindings.length,
            remainingMatchCount: selectedFindings.length,
            remainingByCategory: createEmptyCategoryCounts(),
            summaryText:
              'Highlighted copy created (selected values remain readable and marked with highlight markers). Use "Permanently Redact Selected Information" to remove values.',
            disclaimer: VERIFICATION_DISCLAIMER,
          };

    return {
      mode,
      primaryBlob,
      primaryFilename,
      primaryMimeType: 'text/plain',
      highlightedCopyBlob: highlightedBlob,
      highlightedCopyFilename: `docveil-highlighted-${baseName}.txt`,
      highlightedCopyMimeType: 'text/plain',
      usedPdfFallbackForDocx: false,
      previewText: mode === 'redact' ? redactedRes.outputText : highlightedRes.outputText,
      previewPageUrls: [],
      verification,
    };
  }

  if (parsedDoc.kind === 'docx') {
    const redactedTextPreview = applyTextProtection(parsedDoc.fullText, terms, 'redact').outputText;
    const highlightedTextPreview = applyTextProtection(parsedDoc.fullText, terms, 'highlight').outputText;

    // Build highlighted copy as readable PDF with yellow highlight overlays
    const highlightedPdf = await renderTextLinesToFlattenedPdf(
      parsedDoc.fullText.split(/\r?\n/),
      'highlight',
      terms
    );

    if (mode === 'highlight') {
      return {
        mode: 'highlight',
        primaryBlob: highlightedPdf.blob,
        primaryFilename: `docveil-highlighted-${baseName}.pdf`,
        primaryMimeType: 'application/pdf',
        highlightedCopyBlob: highlightedPdf.blob,
        highlightedCopyFilename: `docveil-highlighted-${baseName}.pdf`,
        highlightedCopyMimeType: 'application/pdf',
        usedPdfFallbackForDocx: false,
        previewText: highlightedTextPreview,
        previewPageUrls: highlightedPdf.pageUrls,
        verification: {
          scannedAt: new Date().toISOString(),
          checkedCount: selectedFindings.length,
          remainingMatchCount: selectedFindings.length,
          remainingByCategory: createEmptyCategoryCounts(),
          summaryText:
            'Highlighted PDF copy created for review. Original sensitive values remain visible behind yellow highlights.',
          disclaimer: VERIFICATION_DISCLAIMER,
        },
      };
    }

    // Mode === 'redact': modify DOCX XML in place and re-extract text to verify
    const docxRes = await processDocxZipModification(parsedDoc.rawBytes, terms, 'redact');
    const reExtracted = await mammoth.extractRawText({
      arrayBuffer: docxRes.modifiedBytes.slice().buffer,
    });
    const verification = buildTextVerification(
      reExtracted.value || '',
      manualTerms,
      selectedFindings.length
    );

    const needsPdfFallback =
      docxRes.unreplacedTerms.length > 0 || verification.remainingMatchCount > 0;

    if (needsPdfFallback) {
      const redactedLines = redactedTextPreview.split(/\r?\n/);
      const fallbackPdf = await renderTextLinesToFlattenedPdf(redactedLines, 'redact', []);
      const fallbackVerify = await verifyRedactedPdfBytes(
        new Uint8Array(await fallbackPdf.blob.arrayBuffer()),
        selectedFindings.length
      );

      return {
        mode: 'redact',
        primaryBlob: fallbackPdf.blob,
        primaryFilename: `docveil-protected-${baseName}.pdf`,
        primaryMimeType: 'application/pdf',
        highlightedCopyBlob: highlightedPdf.blob,
        highlightedCopyFilename: `docveil-highlighted-${baseName}.pdf`,
        highlightedCopyMimeType: 'application/pdf',
        usedPdfFallbackForDocx: true,
        fallbackReason:
          'Some selected items could not be cleanly verified inside Word OOXML text nodes (for example, complex split formatting or text boxes), so DOCVEIL automatically generated a flattened Protected PDF instead.',
        previewText: redactedTextPreview,
        previewPageUrls: fallbackPdf.pageUrls,
        verification: fallbackVerify,
      };
    }

    const docxBlob = new Blob([docxRes.modifiedBytes.slice()], {
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    });

    return {
      mode: 'redact',
      primaryBlob: docxBlob,
      primaryFilename: `docveil-protected-${baseName}.docx`,
      primaryMimeType:
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      highlightedCopyBlob: highlightedPdf.blob,
      highlightedCopyFilename: `docveil-highlighted-${baseName}.pdf`,
      highlightedCopyMimeType: 'application/pdf',
      usedPdfFallbackForDocx: false,
      previewText: reExtracted.value || redactedTextPreview,
      previewPageUrls: [],
      verification,
    };
  }

  // PDF Export (Flattened pixel-redacted PDF + Highlighted PDF)
  const boxesByPage = new Map<number, BoundingBox[]>();
  for (const f of selectedFindings) {
    if (f.bbox) {
      const list = boxesByPage.get(f.pageIndex) ?? [];
      list.push(f.bbox);
      boxesByPage.set(f.pageIndex, list);
    }
  }
  for (const [pageIdxStr, mBoxes] of Object.entries(manualPdfBoxes)) {
    const pageIdx = Number(pageIdxStr);
    const list = boxesByPage.get(pageIdx) ?? [];
    for (const mb of mBoxes) {
      list.push(mb.bbox);
    }
    boxesByPage.set(pageIdx, list);
  }

  const totalSelectedAndManual =
    selectedFindings.filter((f) => Boolean(f.bbox)).length +
    Object.values(manualPdfBoxes).reduce((sum, arr) => sum + arr.length, 0);

  const highlightedPdf = await renderPdfPagesWithBoxes(parsedDoc.pages, boxesByPage, 'highlight');

  if (mode === 'highlight') {
    return {
      mode: 'highlight',
      primaryBlob: highlightedPdf.blob,
      primaryFilename: `docveil-highlighted-${baseName}.pdf`,
      primaryMimeType: 'application/pdf',
      highlightedCopyBlob: highlightedPdf.blob,
      highlightedCopyFilename: `docveil-highlighted-${baseName}.pdf`,
      highlightedCopyMimeType: 'application/pdf',
      usedPdfFallbackForDocx: false,
      previewText: parsedDoc.fullText,
      previewPageUrls: highlightedPdf.pageUrls,
      verification: {
        scannedAt: new Date().toISOString(),
        checkedCount: totalSelectedAndManual,
        remainingMatchCount: selectedFindings.length,
        remainingByCategory: createEmptyCategoryCounts(),
        summaryText:
          'Highlighted PDF copy generated. Sensitive values remain visible beneath yellow highlight overlays for visual review.',
        disclaimer: VERIFICATION_DISCLAIMER,
      },
    };
  }

  const redactedPdf = await renderPdfPagesWithBoxes(parsedDoc.pages, boxesByPage, 'redact');
  const verification = await verifyRedactedPdfBytes(
    new Uint8Array(await redactedPdf.blob.arrayBuffer()),
    selectedFindings.length
  );

  return {
    mode: 'redact',
    primaryBlob: redactedPdf.blob,
    primaryFilename: `docveil-protected-${baseName}.pdf`,
    primaryMimeType: 'application/pdf',
    highlightedCopyBlob: highlightedPdf.blob,
    highlightedCopyFilename: `docveil-highlighted-${baseName}.pdf`,
    highlightedCopyMimeType: 'application/pdf',
    usedPdfFallbackForDocx: false,
    previewText: applyTextProtection(parsedDoc.fullText, terms, 'redact').outputText,
    previewPageUrls: redactedPdf.pageUrls,
    verification,
  };
}
