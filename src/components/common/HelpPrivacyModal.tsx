import React from 'react';
import {
  CheckCircle2,
  EyeOff,
  HelpCircle,
  Lock,
  Smartphone,
  Wifi,
  X,
} from 'lucide-react';

interface HelpPrivacyModalProps {
  open: boolean;
  onClose: () => void;
}

export const HelpPrivacyModal: React.FC<HelpPrivacyModalProps> = ({ open, onClose }) => {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/30 backdrop-blur-[2px] p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="help-privacy-modal-title"
    >
      <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl border border-[#DCE8F5] bg-white p-6 sm:p-8 shadow-xl">
        <div className="flex items-start justify-between gap-4 border-b border-[#DCE8F5] pb-4">
          <div>
            <h2 id="help-privacy-modal-title" className="text-xl font-bold text-[#0F172A]">
              DOCVEIL Privacy, Honesty &amp; Limitations Guide
            </h2>
            <p className="mt-1 text-sm text-[#64748B]">
              Plain-language explanation of how local inspection, optional cloud features, and
              verification work.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Privacy Guide"
            className="rounded-xl p-2 text-[#64748B] hover:bg-[#F2F8FF] hover:text-[#0F172A] transition-colors"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        <div className="mt-5 space-y-5 text-sm leading-relaxed text-[#334155]">
          <section className="rounded-xl border border-[#A7F3D0] bg-[#EAF8F0] p-4">
            <div className="flex items-center gap-2 font-semibold text-[#0F766E]">
              <Lock className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Local Browser Processing by Default</span>
            </div>
            <p className="mt-1.5">
              Document Shield (TXT, PDF, DOCX + OCR fallback), Metadata Shield EXIF/GPS parsing &amp;
              image OCR/pixel redaction, QR decoding, and JSON/CSV/PDF report exports all run locally
              in browser memory. Private files never leave your device unless you explicitly consent
              to optional Gemini AI image editing (which sends only a locally pre-redacted derivative)
              or explicitly connect Gmail to email a report.
            </p>
          </section>

          <section className="space-y-2.5">
            <h3 className="text-base font-semibold text-[#0F172A]">
              Four Honest Inspection States
            </h3>
            <ul className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <li className="rounded-xl border border-[#DCE8F5] bg-[#F8FBFF] p-3">
                <div className="font-semibold text-[#0F172A] flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 text-[#0284C7]" aria-hidden="true" />
                  <span>1. Detected Facts</span>
                </div>
                <p className="mt-1 text-xs text-[#475569]">
                  Observable EXIF tags, parsed URLs, and document or OCR pattern matches actually
                  extracted—never guessed or fabricated.
                </p>
              </li>
              <li className="rounded-xl border border-[#DCE8F5] bg-[#FFFDF5] p-3">
                <div className="font-semibold text-[#0F172A] flex items-center gap-1.5">
                  <HelpCircle className="w-4 h-4 text-[#B45309]" aria-hidden="true" />
                  <span>2. Heuristic Warnings</span>
                </div>
                <p className="mt-1 text-xs text-[#475569]">
                  Rule-based caution signals (e.g., HTTP transport, URL shorteners, PAN/12-digit
                  patterns) requiring human review.
                </p>
              </li>
              <li className="rounded-xl border border-[#DCE8F5] bg-[#F4FBF8] p-3">
                <div className="font-semibold text-[#0F172A] flex items-center gap-1.5">
                  <EyeOff className="w-4 h-4 text-[#0F766E]" aria-hidden="true" />
                  <span>3. User-Confirmed Actions</span>
                </div>
                <p className="mt-1 text-xs text-[#475569]">
                  Redactions, clean exports, optional AI-edited derivatives, unmasked export opt-ins,
                  and Gmail sends that you explicitly confirm.
                </p>
              </li>
              <li className="rounded-xl border border-[#DCE8F5] bg-[#F8FAFC] p-3">
                <div className="font-semibold text-[#0F172A] flex items-center gap-1.5">
                  <Wifi className="w-4 h-4 text-[#64748B]" aria-hidden="true" />
                  <span>4. Unavailable / Clear Limits</span>
                </div>
                <p className="mt-1 text-xs text-[#475569]">
                  Optional external services (Gemini AI editing, Gmail delivery) surface clear
                  unavailable or error states when unconfigured—never fake success.
                </p>
              </li>
            </ul>
          </section>

          <section className="space-y-2">
            <h3 className="text-base font-semibold text-[#0F172A]">
              Important Technical Limitations
            </h3>
            <ul className="list-disc pl-5 space-y-1.5 text-[#334155]">
              <li>
                <strong>Document &amp; OCR Limits:</strong> Scanned PDFs, handwriting, glare, or
                unusual fonts can cause missed detections. Use manual phrases or Manual Protection
                Boxes for names, addresses, faces, and signatures.
              </li>
              <li>
                <strong>DOCX vs Flattened PDF:</strong> Word DOCX redaction updates OOXML text nodes;
                if any selected term cannot be verified in XML, DOCVEIL automatically produces a
                flattened Protected PDF fallback.
              </li>
              <li>
                <strong>QR Safety Honesty:</strong> HTTPS only encrypts traffic in transit. Passing
                local heuristic checks never guarantees a website is completely safe.
              </li>
            </ul>
          </section>

          <section className="rounded-xl border border-[#BAE6FD] bg-[#E8FAFA] p-4">
            <div className="flex items-center gap-2 font-semibold text-[#0284C7]">
              <Smartphone className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Two-Device Manual Exhibition Hand-off</span>
            </div>
            <p className="mt-1.5 text-xs sm:text-sm text-[#334155]">
              Opening DOCVEIL on a phone and a laptop does not automatically synchronize data. After
              scanning a QR code on the phone, generate a compact <strong>Transfer QR</strong>{' '}
              (or copy the Transfer Code / download JSON) and scan or paste it into the laptop&apos;s
              Import panel.
            </p>
          </section>
        </div>

        <div className="mt-6 flex justify-end border-t border-[#DCE8F5] pt-4">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] rounded-xl bg-[#0EA5E9] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#0284C7] transition-colors"
          >
            Got it
          </button>
        </div>
      </div>
    </div>
  );
};
