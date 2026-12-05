import QRCode from 'qrcode';
import JSZip from 'jszip';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

export interface DemoQrSample {
  id: string;
  title: string;
  subtitle: string;
  rawText: string;
  dataUrl: string;
}

const DEMO_LINES = [
  'SYNTHETIC DEMO DOCUMENT — NOT REAL DATA',
  'EXHIBITION SAMPLE REGISTRATION SLIP',
  'Applicant Name: Aarav Sample (Demo Entry)',
  'Contact Email: demo.student@example.test',
  'Mobile Number: +91 98765 00001',
  'PAN Reference: ABCDE1234F',
  '12-Digit Ref: 0000 1111 2222',
  'Address Note: Demo Block B12, Sample Campus Way, 000000',
];

export function generateSyntheticTxtSample(): File {
  const content = [
    ...DEMO_LINES,
    '',
    'Notice: All values above are synthetic exhibition placeholders for testing local TXT privacy scanning.',
  ].join('\n');
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  return new File([blob], 'demo-synthetic-registration.txt', { type: 'text/plain' });
}

export async function generateSyntheticPdfSample(): Promise<File> {
  const pdfDoc = await PDFDocument.create();
  const page = pdfDoc.addPage([612, 792]);
  const boldFont = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const regularFont = await pdfDoc.embedFont(StandardFonts.Helvetica);

  // Light warning box
  page.drawRectangle({
    x: 44,
    y: 700,
    width: 524,
    height: 44,
    color: rgb(0.996, 0.953, 0.78),
    borderColor: rgb(0.96, 0.62, 0.04),
    borderWidth: 1.5,
  });

  page.drawText('SYNTHETIC DEMO PDF — NOT REAL DATA', {
    x: 58,
    y: 716,
    size: 13,
    font: boldFont,
    color: rgb(0.57, 0.25, 0.05),
  });

  page.drawText('EXHIBITION SAMPLE REGISTRATION SLIP', {
    x: 48,
    y: 656,
    size: 16,
    font: boldFont,
    color: rgb(0.06, 0.09, 0.16),
  });

  const bodyLines = DEMO_LINES.slice(2);
  let y = 612;
  for (const line of bodyLines) {
    page.drawText(line, {
      x: 48,
      y,
      size: 12,
      font: regularFont,
      color: rgb(0.1, 0.15, 0.25),
    });
    y -= 34;
  }

  const bytes = await pdfDoc.save();
  return new File([bytes.buffer as ArrayBuffer], 'demo-synthetic-registration.pdf', {
    type: 'application/pdf',
  });
}

export async function generateSyntheticDocxSample(): Promise<File> {
  const zip = new JSZip();

  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`
  );

  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`
  );

  zip.file(
    'word/_rels/document.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>`
  );

  const paragraphsXml = DEMO_LINES.map(
    (line) => `<w:p><w:r><w:t>${line.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</w:t></w:r></w:p>`
  ).join('');

  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    ${paragraphsXml}
    <w:sectPr/>
  </w:body>
</w:document>`
  );

  const bytes = await zip.generateAsync({ type: 'uint8array' });
  return new File([bytes.buffer as ArrayBuffer], 'demo-synthetic-registration.docx', {
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });
}

/**
 * Injects a genuine, spec-compliant TIFF/EXIF APP1 segment into a JPEG byte stream.
 * Allows Metadata Shield to parse real binary EXIF/GPS tags via exifr without fabricating output.
 */
export function injectSyntheticExifIntoJpegBytes(jpegBytes: Uint8Array): Uint8Array {
  if (jpegBytes.length < 4 || jpegBytes[0] !== 0xff || jpegBytes[1] !== 0xd8) {
    throw new Error('Input bytes are not a valid JPEG SOI stream.');
  }

  const encoder = new TextEncoder();
  const makeBytes = encoder.encode('DOCVEIL DemoCam\0');
  const modelBytes = encoder.encode('Exhibition Reference X1\0');
  const softwareBytes = encoder.encode('DemoCamera Firmware 1.0\0');
  const dateBytes = encoder.encode('2026:12:04 10:30:00\0'); // 20 bytes

  const tiffHeaderSize = 8;
  const ifd0Count = 5;
  const ifd0Size = 2 + ifd0Count * 12 + 4;

  const ifd0DataStart = tiffHeaderSize + ifd0Size;
  const makeOffset = ifd0DataStart;
  const modelOffset = makeOffset + makeBytes.length;
  const softwareOffset = modelOffset + modelBytes.length;

  let cursor = softwareOffset + softwareBytes.length;
  if (cursor % 2 !== 0) cursor++;

  const exifIfdOffset = cursor;
  const exifIfdCount = 1;
  const exifIfdSize = 2 + exifIfdCount * 12 + 4;
  const dateOffset = exifIfdOffset + exifIfdSize;

  cursor = dateOffset + dateBytes.length;
  if (cursor % 2 !== 0) cursor++;

  const gpsIfdOffset = cursor;
  const gpsIfdCount = 4;
  const gpsIfdSize = 2 + gpsIfdCount * 12 + 4;
  const gpsLatValuesOffset = gpsIfdOffset + gpsIfdSize;
  const gpsLonValuesOffset = gpsLatValuesOffset + 24;
  const tiffTotalSize = gpsLonValuesOffset + 24;

  const tiff = new Uint8Array(tiffTotalSize);
  const view = new DataView(tiff.buffer);

  tiff[0] = 0x4d;
  tiff[1] = 0x4d;
  view.setUint16(2, 0x002a, false);
  view.setUint32(4, 8, false);

  const writeIfdEntry = (
    entryOffset: number,
    tag: number,
    type: number,
    count: number,
    valueOrOffset: number
  ) => {
    view.setUint16(entryOffset, tag, false);
    view.setUint16(entryOffset + 2, type, false);
    view.setUint32(entryOffset + 4, count, false);
    view.setUint32(entryOffset + 8, valueOrOffset, false);
  };

  view.setUint16(8, ifd0Count, false);
  writeIfdEntry(10, 0x010f, 2, makeBytes.length, makeOffset);
  writeIfdEntry(22, 0x0110, 2, modelBytes.length, modelOffset);
  writeIfdEntry(34, 0x0131, 2, softwareBytes.length, softwareOffset);
  writeIfdEntry(46, 0x8769, 4, 1, exifIfdOffset);
  writeIfdEntry(58, 0x8825, 4, 1, gpsIfdOffset);
  view.setUint32(70, 0, false);

  tiff.set(makeBytes, makeOffset);
  tiff.set(modelBytes, modelOffset);
  tiff.set(softwareBytes, softwareOffset);

  view.setUint16(exifIfdOffset, exifIfdCount, false);
  writeIfdEntry(exifIfdOffset + 2, 0x9003, 2, dateBytes.length, dateOffset);
  view.setUint32(exifIfdOffset + 14, 0, false);
  tiff.set(dateBytes, dateOffset);

  view.setUint16(gpsIfdOffset, gpsIfdCount, false);
  view.setUint16(gpsIfdOffset + 2, 0x0001, false);
  view.setUint16(gpsIfdOffset + 4, 2, false);
  view.setUint32(gpsIfdOffset + 6, 2, false);
  tiff[gpsIfdOffset + 10] = 0x4e;
  tiff[gpsIfdOffset + 11] = 0x00;

  writeIfdEntry(gpsIfdOffset + 14, 0x0002, 5, 3, gpsLatValuesOffset);

  view.setUint16(gpsIfdOffset + 26, 0x0003, false);
  view.setUint16(gpsIfdOffset + 28, 2, false);
  view.setUint32(gpsIfdOffset + 30, 2, false);
  tiff[gpsIfdOffset + 34] = 0x45;
  tiff[gpsIfdOffset + 35] = 0x00;

  writeIfdEntry(gpsIfdOffset + 38, 0x0004, 5, 3, gpsLonValuesOffset);
  view.setUint32(gpsIfdOffset + 50, 0, false);

  const writeRational = (offset: number, num: number, den: number) => {
    view.setUint32(offset, num, false);
    view.setUint32(offset + 4, den, false);
  };

  writeRational(gpsLatValuesOffset, 28, 1);
  writeRational(gpsLatValuesOffset + 8, 36, 1);
  writeRational(gpsLatValuesOffset + 16, 50, 1);

  writeRational(gpsLonValuesOffset, 77, 1);
  writeRational(gpsLonValuesOffset + 8, 12, 1);
  writeRational(gpsLonValuesOffset + 16, 32, 1);

  const app1PayloadLen = 2 + 6 + tiff.length;
  const app1Segment = new Uint8Array(2 + app1PayloadLen);
  const app1View = new DataView(app1Segment.buffer);
  app1Segment[0] = 0xff;
  app1Segment[1] = 0xe1;
  app1View.setUint16(2, app1PayloadLen, false);
  app1Segment.set([0x45, 0x78, 0x69, 0x66, 0x00, 0x00], 4);
  app1Segment.set(tiff, 10);

  const out = new Uint8Array(2 + app1Segment.length + (jpegBytes.length - 2));
  out.set(jpegBytes.slice(0, 2), 0);
  out.set(app1Segment, 2);
  out.set(jpegBytes.slice(2), 2 + app1Segment.length);
  return out;
}

/**
 * Generates a synthetic photo containing BOTH real embedded binary EXIF/GPS headers
 * AND crisp sample text & badge regions so Metadata Shield can demonstrate both
 * EXIF cleaning and image OCR / pixel protection / AI editing safely.
 */
export async function generateSyntheticExifPhotoFile(): Promise<File> {
  const canvas = document.createElement('canvas');
  canvas.width = 1120;
  canvas.height = 760;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context unavailable for synthetic photo generation.');
  }

  const skyGrad = ctx.createLinearGradient(0, 0, 0, 520);
  skyGrad.addColorStop(0, '#E0F2FE');
  skyGrad.addColorStop(1, '#F8FBFF');
  ctx.fillStyle = skyGrad;
  ctx.fillRect(0, 0, 1120, 520);

  ctx.fillStyle = '#D1FAE5';
  ctx.fillRect(0, 520, 1120, 240);

  // Label banner
  ctx.fillStyle = '#FEF3C7';
  ctx.fillRect(48, 32, 1024, 58);
  ctx.strokeStyle = '#F59E0B';
  ctx.lineWidth = 2;
  ctx.strokeRect(48, 32, 1024, 58);
  ctx.fillStyle = '#92400E';
  ctx.font = 'bold 22px Arial, Helvetica, sans-serif';
  ctx.fillText('SYNTHETIC DEMO PHOTO — EMBEDDED TEST EXIF/GPS + VISIBLE SAMPLE BADGE', 76, 69);

  // Visitor badge card resting on table in photo (great for OCR + pixel/blur + Gemini edit demo)
  ctx.fillStyle = '#FFFFFF';
  ctx.strokeStyle = '#94A3B8';
  ctx.lineWidth = 2.5;
  ctx.fillRect(110, 140, 900, 470);
  ctx.strokeRect(110, 140, 900, 470);

  ctx.fillStyle = '#0EA5E9';
  ctx.fillRect(110, 140, 900, 58);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = 'bold 26px Arial, Helvetica, sans-serif';
  ctx.fillText('EXHIBITION PHOTO SAMPLE — VISITOR ID CARD', 142, 178);

  ctx.fillStyle = '#0F172A';
  ctx.font = 'bold 24px Arial, Helvetica, sans-serif';
  ctx.fillText('Contact Email:', 150, 260);
  ctx.font = '600 26px Arial, Helvetica, sans-serif';
  ctx.fillText('demo.student@example.test', 400, 260);

  ctx.font = 'bold 24px Arial, Helvetica, sans-serif';
  ctx.fillText('Mobile Number:', 150, 326);
  ctx.font = '600 26px Arial, Helvetica, sans-serif';
  ctx.fillText('+91 98765 00001', 400, 326);

  ctx.font = 'bold 24px Arial, Helvetica, sans-serif';
  ctx.fillText('PAN Reference:', 150, 392);
  ctx.font = '600 26px Arial, Helvetica, sans-serif';
  ctx.fillText('ABCDE1234F', 400, 392);

  ctx.font = 'bold 24px Arial, Helvetica, sans-serif';
  ctx.fillText('12-Digit Ref:', 150, 458);
  ctx.font = '600 26px Arial, Helvetica, sans-serif';
  ctx.fillText('0000 1111 2222', 400, 458);

  // Signature area
  ctx.strokeStyle = '#CBD5E1';
  ctx.strokeRect(150, 496, 420, 86);
  ctx.fillStyle = '#64748B';
  ctx.font = '15px Arial, Helvetica, sans-serif';
  ctx.fillText('Sample Signature (Draw Manual Blur / Redact Box):', 164, 520);
  ctx.strokeStyle = '#1E293B';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(180, 560);
  ctx.bezierCurveTo(220, 530, 260, 575, 310, 545);
  ctx.bezierCurveTo(350, 528, 380, 570, 430, 545);
  ctx.stroke();

  const jpegBlob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.94)
  );
  if (!jpegBlob) {
    throw new Error('Failed to encode synthetic JPEG.');
  }

  const rawBytes = new Uint8Array(await jpegBlob.arrayBuffer());
  const withExif = injectSyntheticExifIntoJpegBytes(rawBytes);

  return new File([withExif.buffer as ArrayBuffer], 'demo-synthetic-photo-with-exif.jpg', {
    type: 'image/jpeg',
  });
}

export async function generateDemoQrSamples(): Promise<DemoQrSample[]> {
  const specs: Array<{ id: string; title: string; subtitle: string; rawText: string }> = [
    {
      id: 'demo-https',
      title: '1. Ordinary HTTPS URL',
      subtitle: 'Encrypted transport, no obvious caution signals',
      rawText: 'https://example.org/digital-privacy-guide',
    },
    {
      id: 'demo-http',
      title: '2. Unencrypted HTTP URL',
      subtitle: 'Triggers unencrypted HTTP transport warning',
      rawText: 'http://campus-notice-board.example/schedule',
    },
    {
      id: 'demo-shortener',
      title: '3. Shortened URL + Caution Keyword',
      subtitle: 'Triggers shortener & KYC verification caution hints',
      rawText: 'https://bit.ly/verify-kyc-demo-check',
    },
    {
      id: 'demo-text',
      title: '4. Non-URL Plain Text',
      subtitle: 'Classified accurately without web redirection',
      rawText: 'DOCVEIL EXHIBITION BOOTH B12 — LOCAL PRIVACY CHECK',
    },
  ];

  return Promise.all(
    specs.map(async (spec) => {
      const dataUrl = await QRCode.toDataURL(spec.rawText, {
        width: 320,
        margin: 2,
        color: {
          dark: '#0F172A',
          light: '#FFFFFF',
        },
        errorCorrectionLevel: 'M',
      });
      return {
        ...spec,
        dataUrl,
      };
    })
  );
}
