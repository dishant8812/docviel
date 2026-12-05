import React, { useState } from 'react';
import {
  FileText,
  FlaskConical,
  HelpCircle,
  Image as ImageIcon,
  Menu,
  QrCode,
  Shield,
  ShieldCheck,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { useSession } from '../../context/SessionContext';
import type { ModuleId } from '../../types/docveil';

const MODULE_LINKS: Array<{
  id: ModuleId;
  label: string;
  shortLabel: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'document-shield', label: 'Document Shield', shortLabel: 'Documents', icon: FileText },
  { id: 'metadata-shield', label: 'Metadata Shield', shortLabel: 'Metadata', icon: ImageIcon },
  { id: 'qr-inspector', label: 'QR Inspector', shortLabel: 'QR Scan', icon: QrCode },
  { id: 'report-center', label: 'Report Center', shortLabel: 'Reports', icon: ShieldCheck },
];

export const Navbar: React.FC = () => {
  const {
    activeModule,
    setActiveModule,
    reportEntries,
    demoMode,
    setDemoMode,
    isOnline,
    setHelpModalOpen,
  } = useSession();

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const handleNavigate = (id: ModuleId) => {
    setActiveModule(id);
    setMobileMenuOpen(false);
  };

  return (
    <header className="no-print sticky top-0 z-40 border-b border-[#DCE8F5] bg-white/95 backdrop-blur-sm">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 h-16">
        {/* Zone 1: Brand mark & Home link */}
        <button
          type="button"
          onClick={() => handleNavigate('home')}
          className="flex items-center gap-2.5 text-left whitespace-nowrap shrink-0 rounded-xl px-1.5 py-1 hover:bg-[#F2F8FF] transition-colors"
          aria-label="DOCVEIL Home"
        >
          <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#0EA5E9] text-white shadow-xs">
            <Shield className="w-4 h-4" aria-hidden="true" />
          </span>
          <span className="font-display text-lg font-extrabold tracking-tight text-[#0F172A]">
            DOCVEIL
          </span>
        </button>

        {/* Zone 2: Exactly 4 module links on desktop */}
        <nav aria-label="Main modules" className="hidden lg:flex items-center gap-2">
          {MODULE_LINKS.map((item) => {
            const Icon = item.icon;
            const isActive = activeModule === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavigate(item.id)}
                className={`inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-sm font-medium whitespace-nowrap shrink-0 ${
                  isActive
                    ? 'bg-[#EAF4FF] text-[#0284C7] font-semibold'
                    : 'text-[#334155] hover:bg-[#F2F8FF] hover:text-[#0F172A]'
                }`}
                aria-current={isActive ? 'page' : undefined}
              >
                <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{item.label}</span>
                {item.id === 'report-center' && (
                  <span
                    className={`ml-0.5 rounded-md px-1.5 py-0.5 text-xs font-semibold tabular-nums ${
                      reportEntries.length > 0
                        ? 'bg-[#0D9488] text-white'
                        : 'bg-[#E2E8F0] text-[#475569]'
                    }`}
                  >
                    {reportEntries.length}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Compact live status, Demo quick toggle & Help modal */}
        <div className="flex items-center gap-2 shrink-0">
          <span
            className={`hidden sm:inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
              isOnline
                ? 'border-[#A7F3D0] bg-[#EAF8F0] text-[#0F766E]'
                : 'border-[#FDE68A] bg-[#FFF8E5] text-[#B45309]'
            }`}
            title={
              isOnline
                ? 'Browser reports online connectivity'
                : 'Browser is offline — cached local tools remain active'
            }
          >
            {isOnline ? (
              <Wifi className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            ) : (
              <WifiOff className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            )}
            <span>{isOnline ? 'Online' : 'Offline'}</span>
          </span>

          <button
            type="button"
            onClick={() => setDemoMode(!demoMode)}
            aria-pressed={demoMode}
            className={`hidden md:inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              demoMode
                ? 'border-[#FDE68A] bg-[#FFF8E5] text-[#B45309]'
                : 'border-[#DCE8F5] bg-white text-[#334155] hover:bg-[#F2F8FF]'
            }`}
          >
            <FlaskConical className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>{demoMode ? 'Demo Helper: On' : 'Demo Helper'}</span>
          </button>

          <button
            type="button"
            onClick={() => setHelpModalOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#DCE8F5] bg-white px-3 py-2 text-xs sm:text-sm font-medium text-[#334155] hover:bg-[#F2F8FF] hover:text-[#0F172A] transition-colors whitespace-nowrap shrink-0"
            aria-label="Open Privacy and Limitations Guide"
          >
            <HelpCircle className="w-4 h-4 text-[#0284C7]" aria-hidden="true" />
            <span className="hidden sm:inline">Privacy Guide</span>
          </button>

          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            className="lg:hidden inline-flex items-center justify-center rounded-xl border border-[#DCE8F5] bg-white p-2 text-[#334155] hover:bg-[#F2F8FF]"
            aria-expanded={mobileMenuOpen}
            aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
          >
            {mobileMenuOpen ? (
              <X className="w-5 h-5" aria-hidden="true" />
            ) : (
              <Menu className="w-5 h-5" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {/* Responsive mobile drawer */}
      {mobileMenuOpen && (
        <div className="lg:hidden border-t border-[#DCE8F5] bg-white px-4 py-3 space-y-2 shadow-sm">
          <div className="grid grid-cols-1 gap-1.5">
            {MODULE_LINKS.map((item) => {
              const Icon = item.icon;
              const isActive = activeModule === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleNavigate(item.id)}
                  className={`flex items-center justify-between min-h-[44px] rounded-xl px-3.5 py-2.5 text-sm font-medium transition-colors ${
                    isActive
                      ? 'bg-[#EAF4FF] text-[#0284C7] font-semibold'
                      : 'text-[#334155] hover:bg-[#F2F8FF]'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>{item.label}</span>
                  </span>
                  {item.id === 'report-center' && (
                    <span className="rounded-md bg-[#0D9488] px-2 py-0.5 text-xs font-semibold text-white tabular-nums">
                      {reportEntries.length}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          <div className="flex items-center justify-between pt-2 border-t border-[#DCE8F5]">
            <span className="text-xs font-medium text-[#64748B]">
              Connectivity: {isOnline ? 'Online' : 'Offline'}
            </span>
            <button
              type="button"
              onClick={() => setDemoMode(!demoMode)}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold ${
                demoMode
                  ? 'border-[#FDE68A] bg-[#FFF8E5] text-[#B45309]'
                  : 'border-[#DCE8F5] bg-[#F8FBFF] text-[#334155]'
              }`}
            >
              <FlaskConical className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{demoMode ? 'Demo Helper: On' : 'Enable Demo Helper'}</span>
            </button>
          </div>
        </div>
      )}
    </header>
  );
};
