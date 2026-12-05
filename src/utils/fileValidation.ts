import type { DocumentFileKind } from '../types/docveil';

export interface FileValidationResult {
  valid: boolean;
  error?: string;
  normalizedType?: 'image/jpeg' | 'image/png';
}

export interface DocumentValidationResult {
  valid: boolean;
  kind?: DocumentFileKind;
  error?: string;
  redirectToMetadataShield?: boolean;
}

export function validateImageFile(
  file: File,
  options: { maxSizeMb: number; moduleName: string }
): FileValidationResult {
  const lowerName = file.name.toLowerCase();
  const mime = file.type.toLowerCase();

  if (
    mime === 'application/pdf' ||
    lowerName.endsWith('.pdf') ||
    lowerName.endsWith('.docx') ||
    lowerName.endsWith('.txt')
  ) {
    return {
      valid: false,
      error: `${options.moduleName} inspects JPG and PNG images and photos only. For TXT, PDF, or Word DOCX documents, please open Document Shield.`,
    };
  }

  const isJpeg =
    mime === 'image/jpeg' ||
    mime === 'image/jpg' ||
    lowerName.endsWith('.jpg') ||
    lowerName.endsWith('.jpeg');
  const isPng = mime === 'image/png' || lowerName.endsWith('.png');

  if (!isJpeg && !isPng) {
    return {
      valid: false,
      error: `Unsupported image format ("${file.name}"). Please select a JPG, JPEG, or PNG image.`,
    };
  }

  if (file.size === 0) {
    return {
      valid: false,
      error: 'The selected file is empty (0 bytes) and cannot be inspected.',
    };
  }

  const maxBytes = options.maxSizeMb * 1024 * 1024;
  if (file.size > maxBytes) {
    return {
      valid: false,
      error: `File is too large (${(file.size / (1024 * 1024)).toFixed(1)} MB). Maximum supported size is ${options.maxSizeMb} MB.`,
    };
  }

  return {
    valid: true,
    normalizedType: isPng ? 'image/png' : 'image/jpeg',
  };
}

export function validateDocumentFile(
  file: File,
  options: { maxSizeMb: number }
): DocumentValidationResult {
  const lowerName = file.name.toLowerCase();
  const mime = file.type.toLowerCase();

  const isImage =
    mime.startsWith('image/') ||
    /\.(jpg|jpeg|png|webp|gif|bmp|heic|tiff?)$/.test(lowerName);

  if (isImage) {
    return {
      valid: false,
      redirectToMetadataShield: true,
      error:
        'Image files (JPG/PNG) are inspected in Metadata Shield — Intelligent Photo & Image Privacy Scanner, which handles EXIF metadata, image OCR, pixel redaction, and AI image protection.',
    };
  }

  if (lowerName.endsWith('.doc') || mime === 'application/msword') {
    return {
      valid: false,
      error:
        'Legacy binary .DOC files are not supported reliably in browser-local parsing. Please convert the file to .DOCX or .PDF and upload it again.',
    };
  }

  if (lowerName.endsWith('.rtf') || lowerName.endsWith('.odt')) {
    return {
      valid: false,
      error:
        'RTF and ODT documents are not parsed in this version. Please save or export your document as .TXT, .PDF, or .DOCX and upload again.',
    };
  }

  const isTxt = mime === 'text/plain' || lowerName.endsWith('.txt');
  const isPdf = mime === 'application/pdf' || lowerName.endsWith('.pdf');
  const isDocx =
    mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    lowerName.endsWith('.docx');

  if (!isTxt && !isPdf && !isDocx) {
    return {
      valid: false,
      error: `Unsupported file format ("${file.name}"). Supported formats are TXT, PDF, and Word DOCX.`,
    };
  }

  if (file.size === 0) {
    return {
      valid: false,
      error: 'The selected document is empty (0 bytes) and cannot be scanned.',
    };
  }

  const maxBytes = options.maxSizeMb * 1024 * 1024;
  if (file.size > maxBytes) {
    return {
      valid: false,
      error: `Document exceeds the ${options.maxSizeMb} MB local browser limit (${(
        file.size /
        (1024 * 1024)
      ).toFixed(1)} MB).`,
    };
  }

  return {
    valid: true,
    kind: isTxt ? 'txt' : isPdf ? 'pdf' : 'docx',
  };
}

export async function decodeImageFromBlob(blob: Blob): Promise<{
  image: HTMLImageElement;
  objectUrl: string;
  width: number;
  height: number;
}> {
  const objectUrl = URL.createObjectURL(blob);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () =>
        reject(new Error('This image file appears corrupted or cannot be decoded by your browser.'));
      img.src = objectUrl;
    });

    if (image.naturalWidth === 0 || image.naturalHeight === 0) {
      throw new Error('Decoded image has zero dimensions.');
    }

    return {
      image,
      objectUrl,
      width: image.naturalWidth,
      height: image.naturalHeight,
    };
  } catch (err) {
    URL.revokeObjectURL(objectUrl);
    throw err;
  }
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
