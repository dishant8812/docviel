import type {
  ParsedUrlDetails,
  QrAnalysisResult,
  QrHeuristicCheck,
  QrHeuristicStatus,
  QrPayloadType,
  QrTransferPayloadV1,
} from '../types/docveil';

const URL_SHORTENERS = new Set([
  'bit.ly',
  'tinyurl.com',
  't.co',
  'rb.gy',
  'is.gd',
  'cutt.ly',
  'ow.ly',
  'goo.gl',
  'shorturl.at',
  'tiny.cc',
  'buff.ly',
  'rebrand.ly',
  'lnkd.in',
  'soo.gd',
  'cli.re',
  'short.io',
]);

const REDIRECT_PARAM_NAMES = new Set([
  'redirect',
  'redirect_uri',
  'redirect_url',
  'url',
  'next',
  'goto',
  'return',
  'returnurl',
  'dest',
  'destination',
  'target',
  'continue',
]);

const SUSPICIOUS_EXTENSIONS = ['.apk', '.exe', '.zip', '.msi', '.scr', '.bat', '.dmg', '.cmd'];

const SENSITIVE_KEYWORDS = [
  'login',
  'signin',
  'verify',
  'kyc',
  'otp',
  'bank',
  'wallet',
  'refund',
  'prize',
  'claim',
  'secure',
  'password',
  'account',
];

function isIpHost(hostname: string): boolean {
  const clean = hostname.replace(/^\[|\]$/g, '');
  const ipv4Regex = /^(?:\d{1,3}\.){3}\d{1,3}$/;
  if (ipv4Regex.test(clean)) return true;
  if (clean.includes(':')) return true; // IPv6 literal
  return false;
}

function getSubdomainString(hostname: string): string {
  if (isIpHost(hostname)) return 'None (IP address)';
  const parts = hostname.split('.').filter(Boolean);
  if (parts.length <= 2) return 'None';
  return parts.slice(0, -2).join('.');
}

export function classifyQrPayloadType(rawText: string): {
  type: QrPayloadType;
  label: string;
} {
  const trimmed = rawText.trim();
  const lower = trimmed.toLowerCase();

  if (lower.startsWith('http://') || lower.startsWith('https://')) {
    return { type: 'web-url', label: 'Web URL' };
  }
  if (lower.startsWith('upi://') || lower.startsWith('paytmmp://') || lower.startsWith('phonepe://')) {
    return { type: 'payment-uri', label: 'Payment URI' };
  }
  if (trimmed.toUpperCase().startsWith('WIFI:')) {
    return { type: 'wifi-config', label: 'Wi-Fi Configuration' };
  }
  if (lower.startsWith('mailto:') || lower.startsWith('tel:') || lower.startsWith('smsto:') || lower.startsWith('sms:')) {
    return { type: 'contact-action', label: 'Email / Phone / SMS Action' };
  }
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) {
    return { type: 'malformed', label: 'Non-HTTP URI / Custom Scheme' };
  }
  return { type: 'plain-text', label: 'Plain Text' };
}

export function analyzeQrPayload(rawText: string): QrAnalysisResult {
  const trimmed = rawText.trim();
  const { type, label } = classifyQrPayloadType(trimmed);
  const checks: QrHeuristicCheck[] = [];
  const triggeredSignals: string[] = [];
  const riskCategorySet = new Set<string>();

  let parsedUrl: ParsedUrlDetails | null = null;
  let nonUrlNotice: string | null = null;
  let hasCaution = false;
  let hasWarning = false;

  if (type === 'web-url') {
    let urlObj: URL | null = null;
    try {
      urlObj = new URL(trimmed);
    } catch {
      urlObj = null;
    }

    if (!urlObj) {
      hasCaution = true;
      triggeredSignals.push('Malformed URL syntax');
      riskCategorySet.add('Suspicious or malformed destination link');
      checks.push({
        id: 'url-parse',
        checkName: 'URL Structure Parsing',
        outcome: 'caution',
        detail: 'Could not parse as a standard web URL. Treat malformed links cautiously.',
      });
      return {
        rawText: trimmed,
        payloadType: 'malformed',
        payloadTypeLabel: 'Malformed URL',
        parsedUrl: null,
        heuristicStatus: 'Caution Signal',
        checks,
        triggeredSignals,
        potentialRiskCategories: Array.from(riskCategorySet),
        nonUrlNotice: 'This QR payload appears to be a malformed web URL and should not be opened automatically.',
        reputationStatus:
          'Reputation Lookup: Unavailable (Not Configured — Local Heuristic Checks Only)',
      };
    }

    const hostname = urlObj.hostname.toLowerCase();
    const subdomains = getSubdomainString(hostname);
    parsedUrl = {
      fullUrl: urlObj.href,
      protocol: urlObj.protocol,
      hostname: urlObj.hostname,
      subdomains,
      pathname: urlObj.pathname || '/',
      search: urlObj.search || '',
    };

    // 1. Protocol Check
    if (urlObj.protocol === 'http:') {
      hasWarning = true;
      triggeredSignals.push('Unencrypted HTTP protocol');
      riskCategorySet.add('Data interception on unencrypted connections');
      checks.push({
        id: 'protocol',
        checkName: 'Transport Protocol',
        outcome: 'warning',
        detail: 'Uses unencrypted HTTP instead of HTTPS. Data sent to this site is not encrypted in transit.',
      });
    } else {
      checks.push({
        id: 'protocol',
        checkName: 'Transport Protocol',
        outcome: 'clear',
        detail: 'Uses HTTPS encryption in transit. Note: HTTPS alone does not prove a website is legitimate or safe.',
      });
    }

    // 2. URL Shortener & Redirect Params
    const matchedShortener = URL_SHORTENERS.has(hostname) || Array.from(URL_SHORTENERS).some((s) => hostname.endsWith(`.${s}`));
    const foundRedirectParams: string[] = [];
    urlObj.searchParams.forEach((_, key) => {
      if (REDIRECT_PARAM_NAMES.has(key.toLowerCase())) {
        foundRedirectParams.push(key);
      }
    });

    if (matchedShortener || foundRedirectParams.length > 0) {
      hasWarning = true;
      const parts: string[] = [];
      if (matchedShortener) {
        triggeredSignals.push(`URL shortener domain (${hostname})`);
        parts.push(`Uses known URL shortener "${hostname}" which hides the final destination.`);
      }
      if (foundRedirectParams.length > 0) {
        triggeredSignals.push(`Redirect parameter (${foundRedirectParams.join(', ')})`);
        parts.push(`Contains redirect-style query parameter(s): ${foundRedirectParams.join(', ')}.`);
      }
      riskCategorySet.add('Hidden destination / phishing redirection');
      checks.push({
        id: 'shortener-redirect',
        checkName: 'Shorteners & Redirect Parameters',
        outcome: 'warning',
        detail: parts.join(' '),
      });
    } else {
      checks.push({
        id: 'shortener-redirect',
        checkName: 'Shorteners & Redirect Parameters',
        outcome: 'clear',
        detail: 'Not a known URL shortener domain and no common redirect query parameters detected.',
      });
    }

    // 3. Length, Excessive Encoding, or '@' Userinfo Trick
    const percentMatches = trimmed.match(/%[0-9A-Fa-f]{2}/g) ?? [];
    const hasAtTrick = Boolean(urlObj.username || urlObj.password || trimmed.split('/')[2]?.includes('@'));
    const isLong = trimmed.length > 120;
    const excessiveEncoding = percentMatches.length >= 4;

    if (hasAtTrick || isLong || excessiveEncoding) {
      if (hasAtTrick) {
        hasCaution = true;
        triggeredSignals.push('URL contains "@" userinfo authority trick');
        riskCategorySet.add('Phishing or deceptive destination masking');
      } else {
        hasWarning = true;
      }
      if (isLong) triggeredSignals.push(`Long URL (${trimmed.length} characters)`);
      if (excessiveEncoding) triggeredSignals.push(`Excessive percent-encoding (${percentMatches.length} sequences)`);
      checks.push({
        id: 'obfuscation',
        checkName: 'Length, Encoding & Authority Trick',
        outcome: hasAtTrick ? 'caution' : 'warning',
        detail: [
          hasAtTrick ? 'Contains "@" before host, which can disguise the real destination.' : null,
          isLong ? `URL is ${trimmed.length} characters (>120 chars), which can obscure parameters.` : null,
          excessiveEncoding ? `Contains ${percentMatches.length} percent-encoded sequences.` : null,
        ]
          .filter(Boolean)
          .join(' '),
      });
    } else {
      checks.push({
        id: 'obfuscation',
        checkName: 'Length, Encoding & Authority Trick',
        outcome: 'clear',
        detail: `URL length is ${trimmed.length} characters with no "@" authority trick or heavy encoding.`,
      });
    }

    // 4. Raw IP Host
    if (isIpHost(hostname)) {
      hasCaution = true;
      triggeredSignals.push(`Raw IP address host (${hostname})`);
      riskCategorySet.add('Phishing or unverified host infrastructure');
      checks.push({
        id: 'ip-host',
        checkName: 'Domain vs. Raw IP Host',
        outcome: 'caution',
        detail: `Uses raw IP address (${hostname}) instead of a recognizable domain name.`,
      });
    } else {
      checks.push({
        id: 'ip-host',
        checkName: 'Domain vs. Raw IP Host',
        outcome: 'clear',
        detail: 'Uses a standard domain name rather than a raw IP address.',
      });
    }

    // 5. Subdomain Depth & Sensitive Keywords in Subdomain
    const hostLabels = hostname.split('.').filter(Boolean);
    const subdomainLabels = hostLabels.length > 2 ? hostLabels.slice(0, -2) : [];
    const sensitiveSubKeywords = SENSITIVE_KEYWORDS.filter((kw) =>
      subdomainLabels.some((lbl) => lbl.includes(kw))
    );

    if (subdomainLabels.length >= 3 || sensitiveSubKeywords.length > 0) {
      if (sensitiveSubKeywords.length > 0) {
        hasCaution = true;
        triggeredSignals.push(`Sensitive keyword in subdomain (${sensitiveSubKeywords.join(', ')})`);
        riskCategorySet.add('Phishing / brand impersonation');
        riskCategorySet.add('Credential theft');
      } else {
        hasWarning = true;
        triggeredSignals.push(`Deep subdomain structure (${subdomainLabels.length} levels)`);
      }
      checks.push({
        id: 'subdomains',
        checkName: 'Subdomain Pattern Inspection',
        outcome: sensitiveSubKeywords.length > 0 ? 'caution' : 'warning',
        detail: [
          subdomainLabels.length >= 3
            ? `Has ${subdomainLabels.length} subdomain levels (${subdomainLabels.join('.')}).`
            : null,
          sensitiveSubKeywords.length > 0
            ? `Subdomain includes sensitive term(s): ${sensitiveSubKeywords.join(', ')}. Verify the root domain carefully.`
            : null,
        ]
          .filter(Boolean)
          .join(' '),
      });
    } else {
      checks.push({
        id: 'subdomains',
        checkName: 'Subdomain Pattern Inspection',
        outcome: 'clear',
        detail: 'No deep subdomain nesting or sensitive keywords detected in subdomains.',
      });
    }

    // 6. Punycode / IDN
    if (hostname.includes('xn--')) {
      hasCaution = true;
      triggeredSignals.push('Punycode / IDN domain indicator (xn--)');
      riskCategorySet.add('Lookalike domain spoofing (homograph)');
      checks.push({
        id: 'punycode',
        checkName: 'Punycode / IDN Check',
        outcome: 'caution',
        detail: 'Hostname contains "xn--" Punycode encoding, which can represent lookalike international characters.',
      });
    } else {
      checks.push({
        id: 'punycode',
        checkName: 'Punycode / IDN Check',
        outcome: 'clear',
        detail: 'No Punycode (xn--) encoding found in hostname.',
      });
    }

    // 7. Suspicious File Downloads or Credential/Payment Keywords in Path/Query
    const pathAndQuery = `${urlObj.pathname}${urlObj.search}`.toLowerCase();
    const matchedExts = SUSPICIOUS_EXTENSIONS.filter((ext) => urlObj.pathname.toLowerCase().endsWith(ext));
    const matchedPathKeywords = SENSITIVE_KEYWORDS.filter((kw) => pathAndQuery.includes(kw));

    if (matchedExts.length > 0 || matchedPathKeywords.length > 0) {
      if (matchedExts.length > 0) {
        hasCaution = true;
        triggeredSignals.push(`Direct executable/package download (${matchedExts.join(', ')})`);
        riskCategorySet.add('Suspicious software or APK download');
      }
      if (matchedPathKeywords.length > 0) {
        hasWarning = true;
        triggeredSignals.push(`Credential/payment keyword in URL (${matchedPathKeywords.join(', ')})`);
        riskCategorySet.add('Credential theft or payment fraud');
      }
      checks.push({
        id: 'path-keywords',
        checkName: 'Download Extension & Sensitive Path Keywords',
        outcome: matchedExts.length > 0 ? 'caution' : 'warning',
        detail: [
          matchedExts.length > 0
            ? `Points directly to a downloadable file (${matchedExts.join(', ')}).`
            : null,
          matchedPathKeywords.length > 0
            ? `Path/query includes credential or payment terms: ${matchedPathKeywords.join(', ')}.`
            : null,
        ]
          .filter(Boolean)
          .join(' '),
      });
    } else {
      checks.push({
        id: 'path-keywords',
        checkName: 'Download Extension & Sensitive Path Keywords',
        outcome: 'clear',
        detail: 'No direct executable/package download extension or high-risk credential keywords observed in path/query.',
      });
    }
  } else if (type === 'payment-uri') {
    hasWarning = true;
    triggeredSignals.push('Payment URI request');
    riskCategorySet.add('Payment fraud / unintended money transfer');
    nonUrlNotice =
      'This QR code contains a Payment URI (such as upi://). Scanning or opening it in a payment app initiates a payment or mandate prompt—verify the recipient name and amount carefully before paying.';
    checks.push({
      id: 'payment-uri',
      checkName: 'Payment URI Detection',
      outcome: 'warning',
      detail: 'Triggers a payment application flow. Confirm payee identity in person before authorizing.',
    });
  } else if (type === 'wifi-config') {
    hasWarning = true;
    triggeredSignals.push('Wi-Fi network auto-join payload');
    riskCategorySet.add('Untrusted network connection / traffic inspection');
    nonUrlNotice =
      'This QR code contains Wi-Fi credentials (WIFI:...). Connecting to an unknown Wi-Fi network can expose unencrypted traffic to the network operator.';
    checks.push({
      id: 'wifi-config',
      checkName: 'Wi-Fi Configuration Payload',
      outcome: 'warning',
      detail: 'Contains wireless network SSID/security settings. Join only trusted networks.',
    });
  } else if (type === 'contact-action') {
    hasWarning = true;
    triggeredSignals.push('Direct call, SMS, or email trigger');
    riskCategorySet.add('Unwanted subscription or social engineering contact');
    nonUrlNotice =
      'This QR code attempts to trigger a phone call, SMS message, or email draft. Confirm the recipient before sending anything.';
    checks.push({
      id: 'contact-action',
      checkName: 'Action URI Check',
      outcome: 'warning',
      detail: 'Direct communication URI detected. Inspect recipient number or address before acting.',
    });
  } else if (type === 'malformed') {
    hasCaution = true;
    triggeredSignals.push('Non-HTTP custom URI scheme');
    riskCategorySet.add('Unexpected app intent or custom URI execution');
    nonUrlNotice =
      'This QR code uses a custom non-HTTP URI scheme that may attempt to open a local application.';
    checks.push({
      id: 'custom-scheme',
      checkName: 'Custom URI Scheme Check',
      outcome: 'caution',
      detail: 'Contains a non-standard URI scheme rather than a web page URL.',
    });
  } else {
    checks.push({
      id: 'plain-text',
      checkName: 'Payload Classification',
      outcome: 'clear',
      detail: 'Decoded as plain text with no automatic web link or action URI.',
    });
    nonUrlNotice = 'This QR code contains plain text only and does not open a website.';
  }

  const heuristicStatus: QrHeuristicStatus = hasCaution
    ? 'Caution Signal'
    : hasWarning
    ? 'Needs Review'
    : 'No Obvious Signal Detected';

  return {
    rawText: trimmed,
    payloadType: type,
    payloadTypeLabel: label,
    parsedUrl,
    heuristicStatus,
    checks,
    triggeredSignals,
    potentialRiskCategories: Array.from(riskCategorySet),
    nonUrlNotice,
    reputationStatus:
      'Reputation Lookup: Unavailable (Not Configured — Local Heuristic Checks Only)',
  };
}

function sanitizeCleanString(input: string, maxLen: number): string {
  // Remove ASCII control characters except standard space
  const cleaned = input.replace(/[\u0000-\u001F\u007F]/g, '').trim();
  return cleaned.slice(0, maxLen);
}

export function buildTransferPayload(
  analysis: QrAnalysisResult,
  scannedAt = new Date().toISOString()
): QrTransferPayloadV1 {
  return {
    schema: 'docveil-qr-v1',
    scannedAt,
    payloadType: analysis.payloadType,
    contentPreview: sanitizeCleanString(analysis.rawText, 220),
    hostname: analysis.parsedUrl ? sanitizeCleanString(analysis.parsedUrl.hostname, 120) : null,
    heuristicStatus: analysis.heuristicStatus,
    triggeredSignals: analysis.triggeredSignals
      .slice(0, 10)
      .map((sig) => sanitizeCleanString(sig, 100)),
  };
}

export function encodeTransferCode(payload: QrTransferPayloadV1): string {
  const json = JSON.stringify(payload);
  // UTF-8 safe base64 encoding
  const bytes = new TextEncoder().encode(json);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

const ALLOWED_PAYLOAD_TYPES = new Set<QrPayloadType>([
  'web-url',
  'payment-uri',
  'wifi-config',
  'contact-action',
  'plain-text',
  'malformed',
]);

const ALLOWED_HEURISTIC_STATUSES = new Set<QrHeuristicStatus>([
  'Caution Signal',
  'Needs Review',
  'No Obvious Signal Detected',
]);

const ALLOWED_KEYS = new Set([
  'schema',
  'scannedAt',
  'payloadType',
  'contentPreview',
  'hostname',
  'heuristicStatus',
  'triggeredSignals',
]);

export function validateAndParseTransferPayload(rawInput: string): {
  valid: boolean;
  payload?: QrTransferPayloadV1;
  error?: string;
} {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { valid: false, error: 'Transfer payload is empty.' };
  }
  if (trimmed.length > 4000) {
    return { valid: false, error: 'Transfer payload exceeds maximum allowed size (4000 characters).' };
  }

  let jsonText = trimmed;
  if (!trimmed.startsWith('{')) {
    try {
      const binary = atob(trimmed);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
      jsonText = new TextDecoder().decode(bytes);
    } catch {
      return {
        valid: false,
        error: 'Input is neither valid JSON nor a valid DOCVEIL Base64 Transfer Code.',
      };
    }
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return { valid: false, error: 'Malformed JSON in transfer payload.' };
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return { valid: false, error: 'Transfer payload must be a JSON object.' };
  }

  const record = parsed as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!ALLOWED_KEYS.has(key)) {
      return { valid: false, error: `Unexpected field "${key}" in transfer payload.` };
    }
  }

  if (record.schema !== 'docveil-qr-v1') {
    return {
      valid: false,
      error: 'Unrecognized payload schema. Expected "docveil-qr-v1".',
    };
  }

  if (typeof record.scannedAt !== 'string' || Number.isNaN(Date.parse(record.scannedAt))) {
    return { valid: false, error: 'Invalid or missing scannedAt timestamp.' };
  }

  if (
    typeof record.payloadType !== 'string' ||
    !ALLOWED_PAYLOAD_TYPES.has(record.payloadType as QrPayloadType)
  ) {
    return { valid: false, error: 'Invalid payloadType in transfer payload.' };
  }

  if (typeof record.contentPreview !== 'string' || record.contentPreview.length === 0 || record.contentPreview.length > 260) {
    return { valid: false, error: 'Invalid or oversized contentPreview.' };
  }

  if (record.hostname !== null && (typeof record.hostname !== 'string' || record.hostname.length > 150)) {
    return { valid: false, error: 'Invalid hostname field.' };
  }

  if (
    typeof record.heuristicStatus !== 'string' ||
    !ALLOWED_HEURISTIC_STATUSES.has(record.heuristicStatus as QrHeuristicStatus)
  ) {
    return { valid: false, error: 'Invalid heuristicStatus value.' };
  }

  if (
    !Array.isArray(record.triggeredSignals) ||
    record.triggeredSignals.length > 15 ||
    record.triggeredSignals.some((s) => typeof s !== 'string' || s.length > 140)
  ) {
    return { valid: false, error: 'Invalid triggeredSignals array.' };
  }

  return {
    valid: true,
    payload: {
      schema: 'docveil-qr-v1',
      scannedAt: record.scannedAt,
      payloadType: record.payloadType as QrPayloadType,
      contentPreview: sanitizeCleanString(record.contentPreview, 220),
      hostname: record.hostname ? sanitizeCleanString(record.hostname, 120) : null,
      heuristicStatus: record.heuristicStatus as QrHeuristicStatus,
      triggeredSignals: (record.triggeredSignals as string[]).map((s) =>
        sanitizeCleanString(s, 100)
      ),
    },
  };
}
