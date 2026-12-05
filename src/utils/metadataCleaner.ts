import exifr from 'exifr';
import type {
  MetadataCategoryStatus,
  MetadataField,
  MetadataGroup,
  MetadataInspectionResult,
} from '../types/docveil';

function formatTagValue(val: unknown): string {
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    return val.toLocaleString('en-US', {
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
  }
  if (Array.isArray(val)) {
    return val.map((item) => String(item)).join(', ');
  }
  if (typeof val === 'number') {
    return Number.isInteger(val) ? String(val) : val.toFixed(4).replace(/\.?0+$/, '');
  }
  if (typeof val === 'object' && val !== null) {
    try {
      return JSON.stringify(val);
    } catch {
      return '[Structured data]';
    }
  }
  return String(val);
}

export function maskCoordinate(coord: number, axis: 'lat' | 'lon'): string {
  const dir = axis === 'lat' ? (coord >= 0 ? 'N' : 'S') : coord >= 0 ? 'E' : 'W';
  const abs = Math.abs(coord);
  const whole = Math.floor(abs);
  const firstDecimal = Math.floor((abs - whole) * 10);
  return `${whole}.${firstDecimal}***° ${dir}`;
}

export function classifyMetadataGroups(
  parsed: Record<string, unknown> | null | undefined,
  parseError = false
): MetadataInspectionResult {
  if (parseError) {
    const unreadableStatus: MetadataCategoryStatus = 'Not readable';
    return {
      groups: [
        {
          id: 'gps',
          title: 'Location / GPS Metadata',
          status: unreadableStatus,
          riskExplanation:
            'GPS coordinates embedded in photos can reveal your home, school, workplace, or travel stops.',
          fields: [],
        },
        {
          id: 'device',
          title: 'Camera & Device Details',
          status: unreadableStatus,
          riskExplanation:
            'Camera make, model, lens, and software tags can reveal the exact device and OS version used.',
          fields: [],
        },
        {
          id: 'datetime',
          title: 'Capture Date & Time',
          status: unreadableStatus,
          riskExplanation:
            'Original timestamps can expose daily habits, exact schedules, or when a photo was captured.',
          fields: [],
        },
        {
          id: 'other',
          title: 'Other Embedded EXIF Fields',
          status: unreadableStatus,
          riskExplanation:
            'Technical camera parameters and embedded headers can provide extra identifying fingerprints.',
          fields: [],
        },
      ],
      totalFieldsFound: 0,
      hasGps: false,
    };
  }

  const tags = parsed ?? {};

  const gpsFields: MetadataField[] = [];
  const lat = typeof tags.latitude === 'number' && Number.isFinite(tags.latitude) ? tags.latitude : undefined;
  const lon = typeof tags.longitude === 'number' && Number.isFinite(tags.longitude) ? tags.longitude : undefined;
  const alt = typeof tags.GPSAltitude === 'number' && Number.isFinite(tags.GPSAltitude) ? tags.GPSAltitude : undefined;

  if (lat !== undefined) {
    gpsFields.push({
      key: 'latitude',
      label: 'GPS Latitude',
      value: `${lat.toFixed(6)}°`,
      maskedValue: maskCoordinate(lat, 'lat'),
      sensitive: true,
    });
  }
  if (lon !== undefined) {
    gpsFields.push({
      key: 'longitude',
      label: 'GPS Longitude',
      value: `${lon.toFixed(6)}°`,
      maskedValue: maskCoordinate(lon, 'lon'),
      sensitive: true,
    });
  }
  if (alt !== undefined) {
    gpsFields.push({
      key: 'GPSAltitude',
      label: 'GPS Altitude',
      value: `${alt.toFixed(1)} m`,
      maskedValue: 'Masked altitude',
      sensitive: true,
    });
  }

  const deviceKeys: Array<[string, string]> = [
    ['Make', 'Device Manufacturer'],
    ['Model', 'Device Model'],
    ['LensMake', 'Lens Make'],
    ['LensModel', 'Lens Model'],
    ['Software', 'Software / OS'],
    ['HostComputer', 'Host Computer'],
  ];

  const deviceFields: MetadataField[] = [];
  for (const [key, label] of deviceKeys) {
    if (tags[key] !== undefined && tags[key] !== null && String(tags[key]).trim() !== '') {
      deviceFields.push({
        key,
        label,
        value: formatTagValue(tags[key]),
      });
    }
  }

  const dateKeys: Array<[string, string]> = [
    ['DateTimeOriginal', 'Date Taken (Original)'],
    ['CreateDate', 'Creation Timestamp'],
    ['ModifyDate', 'Modified Timestamp'],
    ['OffsetTimeOriginal', 'Timezone Offset'],
  ];

  const datetimeFields: MetadataField[] = [];
  for (const [key, label] of dateKeys) {
    if (tags[key] !== undefined && tags[key] !== null && String(tags[key]).trim() !== '') {
      datetimeFields.push({
        key,
        label,
        value: formatTagValue(tags[key]),
      });
    }
  }

  const consumedKeys = new Set<string>([
    'latitude',
    'longitude',
    'GPSLatitude',
    'GPSLatitudeRef',
    'GPSLongitude',
    'GPSLongitudeRef',
    'GPSAltitude',
    'GPSAltitudeRef',
    ...deviceKeys.map(([k]) => k),
    ...dateKeys.map(([k]) => k),
  ]);

  const otherPreferredKeys: Array<[string, string]> = [
    ['Orientation', 'Orientation'],
    ['ExifImageWidth', 'EXIF Width'],
    ['ExifImageHeight', 'EXIF Height'],
    ['ISO', 'ISO Speed'],
    ['FNumber', 'Aperture (F-Number)'],
    ['ExposureTime', 'Exposure Time'],
    ['FocalLength', 'Focal Length'],
    ['Flash', 'Flash'],
    ['ColorSpace', 'Color Space'],
    ['Artist', 'Artist / Author'],
    ['Copyright', 'Copyright'],
  ];

  const otherFields: MetadataField[] = [];
  for (const [key, label] of otherPreferredKeys) {
    if (
      !consumedKeys.has(key) &&
      tags[key] !== undefined &&
      tags[key] !== null &&
      String(tags[key]).trim() !== ''
    ) {
      consumedKeys.add(key);
      otherFields.push({
        key,
        label,
        value: formatTagValue(tags[key]),
      });
    }
  }

  // Include any remaining non-binary EXIF keys (skip raw buffers like ImageWidth/Height from PNG IHDR if tiny)
  for (const [key, rawVal] of Object.entries(tags)) {
    if (consumedKeys.has(key)) continue;
    if (rawVal === undefined || rawVal === null) continue;
    if (rawVal instanceof Uint8Array || ArrayBuffer.isView(rawVal)) continue;
    // Skip PNG structural IHDR-only fields that aren't personal EXIF metadata
    if (['ImageWidth', 'ImageHeight', 'BitDepth', 'ColorType', 'Compression', 'Filter', 'Interlace'].includes(key)) {
      continue;
    }
    const strVal = formatTagValue(rawVal);
    if (strVal.trim().length === 0 || strVal.length > 160) continue;
    otherFields.push({
      key,
      label: key,
      value: strVal,
    });
    if (otherFields.length >= 16) break;
  }

  const groups: MetadataGroup[] = [
    {
      id: 'gps',
      title: 'Location / GPS Metadata',
      status: gpsFields.length > 0 ? 'Found' : 'Not present',
      riskExplanation:
        'GPS coordinates embedded in photos can reveal home, school, or workplace locations.',
      fields: gpsFields,
    },
    {
      id: 'device',
      title: 'Camera & Device Details',
      status: deviceFields.length > 0 ? 'Found' : 'Not present',
      riskExplanation:
        'Camera and device tags can expose exact phone hardware, lens models, and software versions.',
      fields: deviceFields,
    },
    {
      id: 'datetime',
      title: 'Capture Date & Time',
      status: datetimeFields.length > 0 ? 'Found' : 'Not present',
      riskExplanation:
        'Capture timestamps can reveal daily routines, travel dates, or exact activity windows.',
      fields: datetimeFields,
    },
    {
      id: 'other',
      title: 'Other Embedded EXIF Fields',
      status: otherFields.length > 0 ? 'Found' : 'Not present',
      riskExplanation:
        'Additional EXIF tags (camera settings, author tags, or orientation) can add identifying context.',
      fields: otherFields,
    },
  ];

  const totalFieldsFound =
    gpsFields.length + deviceFields.length + datetimeFields.length + otherFields.length;

  return {
    groups,
    totalFieldsFound,
    hasGps: lat !== undefined && lon !== undefined,
    rawGps:
      lat !== undefined && lon !== undefined
        ? { latitude: lat, longitude: lon, altitude: alt }
        : undefined,
    maskedGpsSummary:
      lat !== undefined && lon !== undefined
        ? `${maskCoordinate(lat, 'lat')}, ${maskCoordinate(lon, 'lon')}`
        : undefined,
  };
}

export async function inspectPhotoMetadata(
  input: Blob | ArrayBuffer | Uint8Array
): Promise<MetadataInspectionResult> {
  try {
    const parsed = await exifr.parse(input, {
      tiff: true,
      exif: true,
      gps: true,
      xmp: true,
      iptc: true,
      jfif: false,
      ihdr: false,
      mergeOutput: true,
    });
    return classifyMetadataGroups(parsed ?? {}, false);
  } catch {
    return classifyMetadataGroups(null, true);
  }
}

export async function cleanImageViaCanvas(
  image: HTMLImageElement,
  outputMimeType: 'image/png' | 'image/jpeg' = 'image/png',
  quality = 0.94
): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not initialize 2D Canvas context for metadata stripping.');
  }

  if (outputMimeType === 'image/jpeg') {
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);

  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob((result) => resolve(result), outputMimeType, quality);
  });

  if (!blob || blob.size === 0) {
    throw new Error(
      `Failed to export cleaned ${outputMimeType === 'image/jpeg' ? 'JPG' : 'PNG'} image.`
    );
  }

  return blob;
}

export async function cleanImageViaCanvasPng(image: HTMLImageElement): Promise<Blob> {
  return cleanImageViaCanvas(image, 'image/png');
}
