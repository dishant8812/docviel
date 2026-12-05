import React from 'react';
import { AlertTriangle, X } from 'lucide-react';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel?: string;
  tone?: 'warning' | 'caution' | 'info';
  onConfirm: () => void;
  onCancel: () => void;
  extraContent?: React.ReactNode;
}

export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel = 'Cancel',
  tone = 'warning',
  onConfirm,
  onCancel,
  extraContent,
}) => {
  if (!open) return null;

  const confirmBtnClass =
    tone === 'caution'
      ? 'bg-[#DC2626] hover:bg-[#B91C1C] text-white'
      : 'bg-[#0EA5E9] hover:bg-[#0284C7] text-white';

  const iconWrapClass =
    tone === 'caution'
      ? 'bg-[#FFF1F0] text-[#DC2626] border-[#FECACA]'
      : 'bg-[#FFF8E5] text-[#B45309] border-[#FDE68A]';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/30 backdrop-blur-[2px] p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
    >
      <div className="w-full max-w-md rounded-2xl border border-[#DCE8F5] bg-white p-6 shadow-xl">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className={`rounded-xl border p-2.5 shrink-0 ${iconWrapClass}`}>
              <AlertTriangle className="w-5 h-5" aria-hidden="true" />
            </div>
            <div>
              <h3 id="confirm-dialog-title" className="text-lg font-semibold text-[#0F172A]">
                {title}
              </h3>
              <p className="mt-1.5 text-sm leading-relaxed text-[#334155]">{description}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close dialog"
            className="rounded-lg p-1.5 text-[#64748B] hover:bg-[#F2F8FF] hover:text-[#0F172A] transition-colors"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        {extraContent && <div className="mt-4">{extraContent}</div>}

        <div className="mt-6 flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5">
          <button
            type="button"
            onClick={onCancel}
            className="min-h-[44px] rounded-xl border border-[#DCE8F5] bg-white px-4 py-2 text-sm font-medium text-[#334155] hover:bg-[#F2F8FF] transition-colors"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className={`min-h-[44px] rounded-xl px-4 py-2 text-sm font-semibold transition-colors ${confirmBtnClass}`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};
