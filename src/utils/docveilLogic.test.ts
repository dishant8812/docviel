import test from 'node:test';
import assert from 'node:assert/strict';
import exifr from 'exifr';
import JSZip from 'jszip';
import {
  detectPatternsInText,
  detectPatternsInOcrLines,
  maskSensitiveValue,
} from './patternDetection';
import { classifyMetadataGroups } from './metadataCleaner';
import {
  analyzeQrPayload,
  buildTransferPayload,
  encodeTransferCode,
  validateAndParseTransferPayload,
} from './qrAnalyzer';
import {
  buildReportCsv,
  buildReportJson,
  buildReportPdfBlob,
  escapeCsvCell,
  formatReportFilename,
} from './reportExporter';
import { injectSyntheticExifIntoJpegBytes } from './syntheticDemo';
import { applyTextProtection, processDocxZipModification } from './documentLogic';
import { validateDocumentFile } from './fileValidation';
import { buildMimeEmailWithAttachment, toBase64Url } from './firebaseGmail';
import { downloadFile, sanitizeDownloadFilename, toValidBlob } from './download';
import { isValidEmailAddress, sanitizeHeaderField } from './gmailMime';
import type { ReportEntry } from '../types/docveil';

test('Document pattern detection matches email, mobile, PAN, and 12-digit numbers with cautious labels', () => {
  const sample =
    'Email: demo.student@example.test | Mobile: +91 98765 00001 | PAN: ABCDE0000F | Ref: 0000 1111 2222';
  const matches = detectPatternsInText(sample);

  assert.equal(matches.length, 4);
  assert.equal(matches[0].label, 'Possible email');
  assert.equal(matches[1].label, 'Mobile-number pattern');
  assert.equal(matches[2].label, 'PAN-format pattern');
  assert.equal(matches[3].label, '12-digit number pattern');

  assert.equal(maskSensitiveValue('email', 'demo.student@example.test').includes('student'), false);
  assert.equal(maskSensitiveValue('pan', 'ABCDE0000F'), 'AB******0F');
  assert.equal(maskSensitiveValue('twelve-digit', '0000 1111 2222'), '**** **** 2222');
});

test('Multi-word OCR bounding boxes merge accurately across adjacent tokens', () => {
  const findings = detectPatternsInOcrLines(
    [
      {
        text: 'Ref: 0000 1111 2222',
        confidence: 91,
        words: [
          { text: 'Ref:', confidence: 90, bbox: { x0: 10, y0: 20, x1: 50, y1: 45 } },
          { text: '0000', confidence: 92, bbox: { x0: 60, y0: 20, x1: 110, y1: 45 } },
          { text: '1111', confidence: 93, bbox: { x0: 120, y0: 20, x1: 170, y1: 45 } },
          { text: '2222', confidence: 90, bbox: { x0: 180, y0: 20, x1: 230, y1: 45 } },
        ],
      },
    ],
    { width: 800, height: 600 }
  );

  assert.equal(findings.length, 1);
  assert.equal(findings[0].category, 'twelve-digit');
  assert.equal(findings[0].bbox.x, 54);
  assert.equal(findings[0].bbox.width, 182);
});

test('Document validation accepts TXT/PDF/DOCX, rejects JPG/PNG toward Metadata Shield, and guides .DOC users', () => {
  const txtFile = new File(['hello'], 'notes.txt', { type: 'text/plain' });
  assert.equal(validateDocumentFile(txtFile, { maxSizeMb: 25 }).kind, 'txt');

  const pdfFile = new File(['%PDF-1.4'], 'form.pdf', { type: 'application/pdf' });
  assert.equal(validateDocumentFile(pdfFile, { maxSizeMb: 25 }).kind, 'pdf');

  const jpgFile = new File(['jpg'], 'photo.jpg', { type: 'image/jpeg' });
  const jpgRes = validateDocumentFile(jpgFile, { maxSizeMb: 25 });
  assert.equal(jpgRes.valid, false);
  assert.equal(jpgRes.redirectToMetadataShield, true);

  const docFile = new File(['legacy'], 'old.doc', { type: 'application/msword' });
  const docRes = validateDocumentFile(docFile, { maxSizeMb: 25 });
  assert.equal(docRes.valid, false);
  assert.ok(docRes.error?.includes('.DOCX'));
});

test('TXT and DOCX OOXML cross-run redaction replaces sensitive terms cleanly', async () => {
  const txtRes = applyTextProtection(
    'Contact: demo.student@example.test | PAN: ABCDE1234F',
    ['demo.student@example.test', 'ABCDE1234F'],
    'redact'
  );
  assert.equal(txtRes.replacedCount, 2);
  assert.equal(txtRes.outputText.includes('demo.student@example.test'), false);
  assert.equal(txtRes.outputText.includes('[REDACTED]'), true);

  // Build synthetic DOCX with text split across multiple <w:t> runs
  const zip = new JSZip();
  zip.file(
    'word/document.xml',
    `<w:document><w:body><w:p><w:r><w:t>Email: demo.</w:t></w:r><w:r><w:t>student@example.test</w:t></w:r></w:p></w:body></w:document>`
  );
  const rawBytes = await zip.generateAsync({ type: 'uint8array' });
  const modified = await processDocxZipModification(
    rawBytes,
    ['demo.student@example.test'],
    'redact'
  );
  assert.equal(modified.replacedHits, 1);
  assert.equal(modified.unreplacedTerms.length, 0);

  const outZip = await JSZip.loadAsync(modified.modifiedBytes);
  const outXml = await outZip.file('word/document.xml')!.async('string');
  assert.equal(outXml.includes('demo.student@example.test'), false);
  assert.equal(outXml.includes('[REDACTED]'), true);
});

test('Metadata classification accurately reports Found vs Not present and masks GPS', () => {
  const withData = classifyMetadataGroups({
    latitude: 28.6139,
    longitude: 77.209,
    Make: 'TestPhone',
    Model: 'Model A',
    DateTimeOriginal: new Date('2026-05-01T10:00:00Z'),
  });

  assert.equal(withData.hasGps, true);
  assert.equal(withData.groups.find((g) => g.id === 'gps')?.status, 'Found');
  assert.equal(withData.groups.find((g) => g.id === 'device')?.status, 'Found');
  assert.equal(withData.groups.find((g) => g.id === 'datetime')?.status, 'Found');
  assert.equal(withData.groups.find((g) => g.id === 'other')?.status, 'Not present');
  assert.ok(withData.maskedGpsSummary?.includes('28.6***'));

  const empty = classifyMetadataGroups({});
  assert.equal(empty.totalFieldsFound, 0);
  assert.ok(empty.groups.every((g) => g.status === 'Not present'));
});

test('Synthetic EXIF JPEG injector produces valid EXIF/GPS readable by exifr', async () => {
  const minimalJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
  const injected = injectSyntheticExifIntoJpegBytes(minimalJpeg);
  const parsed = await exifr.parse(injected, {
    tiff: true,
    exif: true,
    gps: true,
    mergeOutput: true,
  });
  assert.equal(parsed.Make, 'DOCVEIL DemoCam');
  assert.equal(parsed.Model, 'Exhibition Reference X1');
  assert.ok(Math.abs(parsed.latitude - (28 + 36 / 60 + 50 / 3600)) < 0.001);
  assert.ok(Math.abs(parsed.longitude - (77 + 12 / 60 + 32 / 3600)) < 0.001);
});

test('QR analyzer evaluates HTTPS, HTTP, shorteners, raw IP, punycode, and plain text accurately', () => {
  const httpsRes = analyzeQrPayload('https://example.org/digital-safety');
  assert.equal(httpsRes.heuristicStatus, 'No Obvious Signal Detected');

  const httpRes = analyzeQrPayload('http://notice.example/info');
  assert.equal(httpRes.heuristicStatus, 'Needs Review');
  assert.ok(httpRes.triggeredSignals.some((s) => s.includes('HTTP')));

  const shortRes = analyzeQrPayload('https://bit.ly/verify-kyc-demo');
  assert.equal(shortRes.heuristicStatus, 'Needs Review');
  assert.ok(shortRes.triggeredSignals.some((s) => s.includes('bit.ly')));

  const ipRes = analyzeQrPayload('http://192.168.1.50/login.apk');
  assert.equal(ipRes.heuristicStatus, 'Caution Signal');

  const punyRes = analyzeQrPayload('https://xn--exmple-cua.com/signin');
  assert.equal(punyRes.heuristicStatus, 'Caution Signal');

  const textRes = analyzeQrPayload('Plain exhibition booth label');
  assert.equal(textRes.payloadType, 'plain-text');
  assert.equal(textRes.heuristicStatus, 'No Obvious Signal Detected');
});

test('Transfer QR payload builder and validator enforce schema, types, and reject tampered inputs', () => {
  const analysis = analyzeQrPayload('https://bit.ly/verify-kyc-demo');
  const payload = buildTransferPayload(analysis, '2026-12-04T10:00:00.000Z');
  const code = encodeTransferCode(payload);

  const validCodeResult = validateAndParseTransferPayload(code);
  assert.equal(validCodeResult.valid, true);
  assert.equal(validCodeResult.payload?.schema, 'docveil-qr-v1');
  assert.equal(validCodeResult.payload?.hostname, 'bit.ly');

  const invalidSchema = validateAndParseTransferPayload(
    JSON.stringify({ ...payload, schema: 'other-app-v2' })
  );
  assert.equal(invalidSchema.valid, false);

  const extraField = validateAndParseTransferPayload(
    JSON.stringify({ ...payload, injectedScript: '<script>' })
  );
  assert.equal(extraField.valid, false);
});

test('Report exporter masks by default, names DOCVEIL_Report files, and produces valid PDF bytes + MIME attachments', async () => {
  const entries: ReportEntry[] = [
    {
      id: 'rec-1',
      createdAt: '2026-12-04T10:00:00.000Z',
      module: 'document-shield',
      moduleTitle: 'Document Shield',
      sourceLabel: 'demo.pdf',
      isDemoData: true,
      detectedCategoriesOrSignals: ['Possible email'],
      findingDetails: [
        {
          label: 'Possible email',
          maskedValue: 'de***@e***t',
          rawValue: 'demo@example.test',
        },
      ],
      actionsTaken: ['Redacted 1 region'],
      statuses: ['detected', 'protected', 'verified-after-export'],
      verificationOutcome: '0 patterns detected on re-scan',
      unresolvedLimitations: ['OCR limitation applies'],
      counts: { detected: 1, protected: 1, verified: 1 },
    },
  ];

  const sampleDate = new Date(2026, 11, 5, 8, 9);
  assert.equal(formatReportFilename('pdf', sampleDate), 'DOCVEIL_Report_2026-12-05_08-09.pdf');

  const maskedJson = buildReportJson(entries, false);
  assert.equal(maskedJson.includes('demo@example.test'), false);
  assert.equal(maskedJson.includes('de***@e***t'), true);

  const unmaskedJson = buildReportJson(entries, true);
  assert.equal(unmaskedJson.includes('demo@example.test'), true);

  const csv = buildReportCsv(entries, false);
  assert.equal(csv.includes('demo@example.test'), false);
  assert.equal(escapeCsvCell('=CMD()'), "'=CMD()");

  const pdfBlob = buildReportPdfBlob(entries, false, 'All Modules');
  const pdfHead = new TextDecoder().decode((await pdfBlob.arrayBuffer()).slice(0, 5));
  assert.equal(pdfHead, '%PDF-');

  const mime = buildMimeEmailWithAttachment({
    to: 'recipient@example.com',
    from: 'sender@example.com',
    subject: 'DOCVEIL PDF Report',
    bodyText: 'Attached is your masked report.',
    attachment: {
      filename: 'DOCVEIL_Report_2026-12-05_08-09.pdf',
      mimeType: 'application/pdf',
      base64Content: 'JVBERi0xLjQ=',
    },
  });
  assert.ok(mime.includes('To: recipient@example.com'));
  assert.ok(mime.includes('filename="DOCVEIL_Report_2026-12-05_08-09.pdf"'));
  assert.equal(toBase64Url('test+/=').includes('+'), false);
});

test('downloadFile validation rejects null/empty inputs and accepts sliced binary buffers', async () => {
  const emptyBlobRes = downloadFile(new Blob([]), 'empty.pdf');
  assert.equal(emptyBlobRes.ok, false);
  assert.equal(emptyBlobRes.status, 'invalid');

  const nullRes = downloadFile(null, 'missing.json');
  assert.equal(nullRes.ok, false);
  assert.equal(nullRes.status, 'invalid');

  const emptyStr = toValidBlob('');
  assert.equal(emptyStr.blob, null);

  // Verify Uint8Array with non-zero byteOffset does not leak surrounding backing buffer bytes
  const backing = new Uint8Array([0x00, 0x01, 0x25, 0x50, 0x44, 0x46, 0x2d, 0x99]);
  const subSlice = backing.subarray(2, 7); // "%PDF-"
  const prepared = toValidBlob(subSlice, 'application/pdf');
  assert.ok(prepared.blob);
  assert.equal(prepared.blob!.size, 5);
  assert.equal(await prepared.blob!.text(), '%PDF-');

  assert.equal(sanitizeDownloadFilename('report<>:bad?.pdf'), 'report_bad_.pdf');
});

test('Gmail MIME & email validation reject invalid addresses and strip CRLF header injection', () => {
  assert.equal(isValidEmailAddress('dishant8812@gmail.com'), true);
  assert.equal(isValidEmailAddress('bad@'), false);
  assert.equal(isValidEmailAddress('user@example.com\r\nBcc: evil@attacker.test'), false);
  assert.equal(sanitizeHeaderField('Hello\r\nBcc: evil@x.com'), 'Hello Bcc: evil@x.com');
});
