import React, { useState } from 'react';
import { AlertTriangle, Check, CheckCircle2, Copy, Download, ExternalLink } from 'lucide-react';
import type { DownloadResult } from '../../utils/download';

interface DownloadStatusBannerProps {
  result: DownloadResult | null;
  className?: string;
}

export const DownloadStatusBanner: React.FC<DownloadStatusBannerProps> = ({
  result,
  className = '',
}) => {
  const [copied, setCopied] = useState(false);

  if (!result) return null;

  const isSuccess = result.ok;

  const handleCopyText = async () => {
    if (!result.textContent) return;
    try {
      await navigator.clipboard.writeText(result.textContent);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      try {
        const ta = document.createElement('textarea');
        ta.value = result.textContent;
        ta.style.position = 'fixed';
        ta.style.left = '-9999px';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      } catch {
        // Ignore copy fallback failure
      }
    }
  };

  return (
    <div
      role="status"
      aria-live="polite"
      className={`rounded-xl border px-3.5 py-2.5 text-xs sm:text-sm flex flex-wrap items-center justify-between gap-2.5 ${
        isSuccess
          ? 'border-[#A7F3D0] bg-[#EAF8F0] text-[#0F766E]'
          : 'border-[#FECACA] bg-[#FFF1F0] text-[#991B1B]'
      } ${className}`}
    >
      <div className="flex items-start gap-2 min-w-0">
        {isSuccess ? (
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-[#0F766E]" aria-hidden="true" />
        ) : (
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#DC2626]" aria-hidden="true" />
        )}
        <div className="min-w-0">
          <p className="font-semibold break-all">{result.message}</p>
          {isSuccess && (
            <p className="text-[11px] text-[#0F766E]/90">
              {result.isEmbeddedIframe
                ? 'Embedded preview frames may block direct file downloads. Use Save Directly, or click Open in New Tab to save/print from a full browser tab.'
                : 'If your browser blocked automatic saving, use Save Directly or Open in New Tab.'}
            </p>
          )}
        </div>
      </div>

      {isSuccess && (result.objectUrl || result.textContent) && (
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {result.objectUrl && (
            <a
              href={result.objectUrl}
              download={result.filename}
              className="inline-flex items-center gap-1 rounded-lg border border-[#A7F3D0] bg-white px-2.5 py-1 text-xs font-semibold text-[#0F766E] hover:bg-[#F2F8FF] whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Save Directly</span>
            </a>
          )}
          {result.objectUrl && (
            <a
              href={result.objectUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded-lg border border-[#BAE6FD] bg-white px-2.5 py-1 text-xs font-semibold text-[#0284C7] hover:bg-[#EAF4FF] whitespace-nowrap"
            >
              <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Open in New Tab</span>
            </a>
          )}
          {result.textContent && (
            <button
              type="button"
              onClick={() => void handleCopyText()}
              className="inline-flex items-center gap-1 rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1 text-xs font-semibold text-[#334155] hover:bg-[#F8FBFF] whitespace-nowrap"
            >
              {copied ? (
                <Check className="w-3.5 h-3.5 text-[#0F766E]" aria-hidden="true" />
              ) : (
                <Copy className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>{copied ? 'Copied' : 'Copy Text'}</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
};
