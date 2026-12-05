import React from 'react';
import {
  ArrowRight,
  CheckCircle2,
  FileText,
  FlaskConical,
  HelpCircle,
  Image as ImageIcon,
  Lock,
  QrCode,
  ShieldCheck,
  AlertTriangle,
} from 'lucide-react';
import { useSession } from '../context/SessionContext';
import type { ModuleId } from '../types/docveil';

const MODULES: Array<{
  id: Exclude<ModuleId, 'home'>;
  title: string;
  subtitle: string;
  description: string;
  capability: string;
  icon: React.ComponentType<{ className?: string }>;
  tintClass: string;
  iconColorClass: string;
}> = [
  {
    id: 'document-shield',
    title: 'Document Shield',
    subtitle: 'Intelligent Document File Scanner',
    description:
      'Scan TXT, searchable or scanned PDF (with OCR fallback), and Microsoft Word DOCX files locally. Highlight sensitive findings or permanently redact & flatten protected copies.',
    capability: 'TXT · PDF · DOCX · Redact & Verify',
    icon: FileText,
    tintClass: 'bg-[#E8FAFA] border-[#BAE6FD]',
    iconColorClass: 'text-[#0284C7]',
  },
  {
    id: 'metadata-shield',
    title: 'Metadata Shield',
    subtitle: 'Intelligent Photo & Image Privacy Scanner',
    description:
      'Inspect photos for embedded EXIF/GPS tags, run local image OCR & manual box redaction (cover, blur, pixelate), export clean PNGs, and optionally edit pre-redacted images with Gemini AI.',
    capability: 'EXIF/GPS · Image OCR · Blur/Redact · Gemini Edit',
    icon: ImageIcon,
    tintClass: 'bg-[#EAF8F0] border-[#A7F3D0]',
    iconColorClass: 'text-[#0F766E]',
  },
  {
    id: 'qr-inspector',
    title: 'QR Intelligence Inspector',
    subtitle: 'QR & Website Risk Analyzer',
    description:
      'Decode QR codes via camera or image upload, review transparent local URL heuristics before opening anything, and transfer results manually from phone to laptop.',
    capability: 'jsQR Decode · URL Heuristics · Transfer QR',
    icon: QrCode,
    tintClass: 'bg-[#FFF8E5] border-[#FDE68A]',
    iconColorClass: 'text-[#B45309]',
  },
  {
    id: 'report-center',
    title: 'DOCVEIL Report Center',
    subtitle: 'Combined Findings, Exports & Gmail Delivery',
    description:
      'Review unified session findings masked by default, download clean JSON, CSV, or PDF reports, and optionally email exported reports through your connected Gmail account.',
    capability: 'Masked Summary · JSON/CSV/PDF · Gmail',
    icon: ShieldCheck,
    tintClass: 'bg-[#EAF4FF] border-[#BAE6FD]',
    iconColorClass: 'text-[#0EA5E9]',
  },
];

export const Home: React.FC = () => {
  const { setActiveModule, setDemoMode, reportEntries } = useSession();

  const handleStartSyntheticDemo = () => {
    setDemoMode(true);
    setActiveModule('document-shield');
  };

  return (
    <div className="space-y-8">
      {/* Hero Card */}
      <section className="rounded-2xl border border-[#DCE8F5] bg-white p-6 sm:p-10 shadow-xs">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
          <div className="lg:col-span-8 space-y-5">
            <div className="inline-flex items-center gap-2 rounded-lg border border-[#A7F3D0] bg-[#EAF8F0] px-3 py-1.5 text-xs font-semibold text-[#0F766E]">
              <Lock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Local-First Browser Processing — Private Files Stay On Your Device</span>
            </div>

            <div className="space-y-2">
              <h1 className="font-display text-3xl sm:text-4xl lg:text-5xl font-extrabold tracking-tight text-[#0F172A] text-balance">
                DOCVEIL — Intelligent Digital Privacy Protection System
              </h1>
              <p className="text-base sm:text-lg font-semibold text-[#0284C7]">
                Scan. Discover. Protect. Verify.
              </p>
            </div>

            <p className="max-w-2xl text-base leading-relaxed text-[#334155]">
              Inspect documents (TXT, PDF, DOCX), photos (EXIF metadata &amp; embedded visual text),
              and QR codes locally inside your browser before sharing or opening them. Apply
              permanent redactions, strip hidden metadata, verify outputs, and export clean
              reports.
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                onClick={() => setActiveModule('document-shield')}
                className="min-h-[44px] inline-flex items-center gap-2 rounded-xl bg-[#0EA5E9] px-5 py-3 text-sm sm:text-base font-semibold text-white hover:bg-[#0284C7] transition-colors shadow-xs whitespace-nowrap shrink-0"
              >
                <span>Start a Scan</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={handleStartSyntheticDemo}
                className="min-h-[44px] inline-flex items-center gap-2 rounded-xl border border-[#DCE8F5] bg-[#F8FBFF] px-5 py-3 text-sm sm:text-base font-semibold text-[#0F172A] hover:bg-[#EAF4FF] transition-colors whitespace-nowrap shrink-0"
              >
                <FlaskConical className="w-4 h-4 text-[#B45309]" aria-hidden="true" />
                <span>Try Safe Synthetic Demo</span>
              </button>
            </div>
          </div>

          <div className="lg:col-span-4 rounded-2xl border border-[#DCE8F5] bg-[#F2F8FF] p-5 space-y-4">
            <h2 className="text-sm font-bold text-[#0F172A]">
              How DOCVEIL Distinguishes Results
            </h2>
            <ul className="space-y-3 text-xs sm:text-sm text-[#334155]">
              <li className="flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-[#0284C7] mt-0.5 shrink-0" aria-hidden="true" />
                <span>
                  <strong className="text-[#0F172A]">Detected Facts:</strong> Observable EXIF tags,
                  parsed URLs, and document/OCR pattern matches actually extracted.
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-[#B45309] mt-0.5 shrink-0" aria-hidden="true" />
                <span>
                  <strong className="text-[#0F172A]">Heuristic Warnings:</strong> Rule-based
                  caution signals requiring your review—never fabricated safety scores.
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <ShieldCheck className="w-4 h-4 text-[#0F766E] mt-0.5 shrink-0" aria-hidden="true" />
                <span>
                  <strong className="text-[#0F172A]">User-Confirmed Actions:</strong> Redactions,
                  PNG/PDF exports, optional consented AI edits, and report emails you approve.
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <HelpCircle className="w-4 h-4 text-[#64748B] mt-0.5 shrink-0" aria-hidden="true" />
                <span>
                  <strong className="text-[#0F172A]">Clear Limitations:</strong> Optional external
                  services never run silently without your explicit confirmation.
                </span>
              </li>
            </ul>
          </div>
        </div>
      </section>

      {/* 2x2 Module Grid */}
      <section aria-labelledby="modules-heading" className="space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="modules-heading" className="text-xl font-bold text-[#0F172A]">
            Four Digital Privacy Protection Modules
          </h2>
          <span className="text-sm text-[#64748B] tabular-nums">
            Session records logged: {reportEntries.length}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {MODULES.map((mod) => {
            const Icon = mod.icon;
            return (
              <article
                key={mod.id}
                className="flex flex-col justify-between rounded-2xl border border-[#DCE8F5] bg-white p-6 shadow-xs hover:border-[#BAE6FD] transition-colors"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex items-center gap-3">
                      <div
                        className={`flex h-11 w-11 items-center justify-center rounded-xl border ${mod.tintClass} ${mod.iconColorClass} shrink-0`}
                      >
                        <Icon className="w-5 h-5" aria-hidden="true" />
                      </div>
                      <div>
                        <h3 className="text-lg font-bold text-[#0F172A]">{mod.title}</h3>
                        <p className="text-xs font-medium text-[#64748B]">{mod.subtitle}</p>
                      </div>
                    </div>
                  </div>

                  <p className="text-sm leading-relaxed text-[#334155]">{mod.description}</p>
                </div>

                <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-[#EAF4FF] pt-4">
                  <span className="text-xs font-medium text-[#64748B]">{mod.capability}</span>
                  <button
                    type="button"
                    onClick={() => setActiveModule(mod.id)}
                    className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl bg-[#0EA5E9] px-4 py-2 text-sm font-semibold text-white hover:bg-[#0284C7] transition-colors whitespace-nowrap shrink-0"
                  >
                    <span>Open Module</span>
                    <ArrowRight className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
};
