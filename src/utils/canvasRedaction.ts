import type { BoundingBox, PhotoProtectionStyle } from '../types/docveil';

export function clampBoxToImage(
  box: BoundingBox,
  imageWidth: number,
  imageHeight: number
): BoundingBox {
  const x = Math.max(0, Math.min(Math.round(box.x), imageWidth - 1));
  const y = Math.max(0, Math.min(Math.round(box.y), imageHeight - 1));
  const width = Math.max(1, Math.min(Math.round(box.width), imageWidth - x));
  const height = Math.max(1, Math.min(Math.round(box.height), imageHeight - y));
  return { x, y, width, height };
}

function pixelateRegion(
  ctx: CanvasRenderingContext2D,
  source: HTMLImageElement,
  box: BoundingBox,
  imageWidth: number,
  imageHeight: number,
  tileRatio = 0.14
): void {
  const blockSize = Math.max(8, Math.round(Math.min(box.width, box.height) * tileRatio));
  const smallW = Math.max(2, Math.floor(box.width / blockSize));
  const smallH = Math.max(2, Math.floor(box.height / blockSize));

  const tempCanvas = document.createElement('canvas');
  tempCanvas.width = smallW;
  tempCanvas.height = smallH;
  const tempCtx = tempCanvas.getContext('2d');
  if (!tempCtx) return;

  tempCtx.imageSmoothingEnabled = true;
  tempCtx.drawImage(
    source,
    box.x,
    box.y,
    box.width,
    box.height,
    0,
    0,
    smallW,
    smallH
  );

  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(
    tempCanvas,
    0,
    0,
    smallW,
    smallH,
    box.x,
    box.y,
    Math.min(box.width, imageWidth - box.x),
    Math.min(box.height, imageHeight - box.y)
  );
  ctx.restore();
}

function blurRegion(
  ctx: CanvasRenderingContext2D,
  source: HTMLImageElement,
  box: BoundingBox,
  imageWidth: number,
  imageHeight: number
): void {
  const pad = 24;
  const sx = Math.max(0, box.x - pad);
  const sy = Math.max(0, box.y - pad);
  const sw = Math.min(imageWidth - sx, box.width + (box.x - sx) + pad);
  const sh = Math.min(imageHeight - sy, box.height + (box.y - sy) + pad);

  const downW = Math.max(2, Math.floor(box.width / 16));
  const downH = Math.max(2, Math.floor(box.height / 16));
  const tinyCanvas = document.createElement('canvas');
  tinyCanvas.width = downW;
  tinyCanvas.height = downH;
  const tinyCtx = tinyCanvas.getContext('2d');
  if (!tinyCtx) return;

  tinyCtx.imageSmoothingEnabled = true;
  tinyCtx.drawImage(source, box.x, box.y, box.width, box.height, 0, 0, downW, downH);

  const paddedCanvas = document.createElement('canvas');
  paddedCanvas.width = sw;
  paddedCanvas.height = sh;
  const paddedCtx = paddedCanvas.getContext('2d');
  if (!paddedCtx) return;

  // Fill completely opaque backdrop from source context, then overwrite target box with stretched downscale
  paddedCtx.drawImage(source, sx, sy, sw, sh, 0, 0, sw, sh);
  const offsetX = box.x - sx;
  const offsetY = box.y - sy;
  paddedCtx.imageSmoothingEnabled = true;
  paddedCtx.drawImage(tinyCanvas, 0, 0, downW, downH, offsetX, offsetY, box.width, box.height);

  // Apply blur over an opaque intermediate canvas so edges never blend with transparent alpha
  const finalCanvas = document.createElement('canvas');
  finalCanvas.width = sw;
  finalCanvas.height = sh;
  const finalCtx = finalCanvas.getContext('2d');
  if (!finalCtx) return;

  finalCtx.drawImage(paddedCanvas, 0, 0);
  try {
    finalCtx.filter = 'blur(12px)';
    finalCtx.drawImage(paddedCanvas, 0, 0);
    finalCtx.filter = 'none';
  } catch {
    // Downscaled opaque stretched pixels already obscure characters when filter is unsupported
  }

  ctx.save();
  ctx.drawImage(
    finalCanvas,
    offsetX,
    offsetY,
    box.width,
    box.height,
    box.x,
    box.y,
    Math.min(box.width, imageWidth - box.x),
    Math.min(box.height, imageHeight - box.y)
  );
  ctx.restore();
}

export async function applyCanvasRedactions(
  image: HTMLImageElement,
  boxes: BoundingBox[],
  outputMimeType: 'image/png' | 'image/jpeg' = 'image/png',
  style: PhotoProtectionStyle | 'highlight' = 'opaque'
): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not initialize 2D Canvas context for pixel protection.');
  }

  if (outputMimeType === 'image/jpeg') {
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);

  for (const rawBox of boxes) {
    const box = clampBoxToImage(rawBox, canvas.width, canvas.height);
    if (style === 'highlight') {
      ctx.save();
      ctx.fillStyle = 'rgba(250, 204, 21, 0.38)';
      ctx.fillRect(box.x, box.y, box.width, box.height);
      ctx.strokeStyle = '#D97706';
      ctx.lineWidth = Math.max(2, Math.round(Math.min(canvas.width, canvas.height) * 0.003));
      ctx.strokeRect(box.x, box.y, box.width, box.height);
      ctx.restore();
    } else if (style === 'pixelate') {
      pixelateRegion(ctx, image, box, canvas.width, canvas.height);
    } else if (style === 'blur') {
      blurRegion(ctx, image, box, canvas.width, canvas.height);
    } else {
      ctx.save();
      ctx.globalAlpha = 1.0;
      ctx.fillStyle = '#0F172A';
      ctx.fillRect(box.x, box.y, box.width, box.height);
      ctx.restore();
    }
  }

  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob((result) => resolve(result), outputMimeType, 0.94);
  });

  if (!blob || blob.size === 0) {
    throw new Error('Failed to export protected image blob from Canvas.');
  }

  return blob;
}
