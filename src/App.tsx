import React from 'react';
import { SessionProvider, useSession } from './context/SessionContext';
import { GmailProvider } from './context/GmailContext';
import { Navbar } from './components/common/Navbar';
import { HelpPrivacyModal } from './components/common/HelpPrivacyModal';
import { ModuleErrorBoundary } from './components/common/ModuleErrorBoundary';
import { Home } from './pages/Home';
import { DocumentShield } from './modules/DocumentShield/DocumentShield';
import { MetadataShield } from './modules/MetadataShield/MetadataShield';
import { QrInspector } from './modules/QrInspector/QrInspector';
import { ReportCenter } from './modules/ReportCenter/ReportCenter';

const DocveilWorkspace: React.FC = () => {
  const { activeModule, helpModalOpen, setHelpModalOpen } = useSession();

  return (
    <div className="min-h-screen flex flex-col bg-[#F2F8FF] text-[#0F172A]">
      <Navbar />

      <main className="flex-1 mx-auto w-full max-w-7xl px-4 sm:px-6 py-6 sm:py-8">
        {activeModule === 'home' && <Home />}
        {activeModule === 'document-shield' && (
          <ModuleErrorBoundary moduleName="Document Shield">
            <DocumentShield />
          </ModuleErrorBoundary>
        )}
        {activeModule === 'metadata-shield' && (
          <ModuleErrorBoundary moduleName="Metadata Shield">
            <MetadataShield />
          </ModuleErrorBoundary>
        )}
        {activeModule === 'qr-inspector' && (
          <ModuleErrorBoundary moduleName="QR Intelligence Inspector">
            <QrInspector />
          </ModuleErrorBoundary>
        )}
        {activeModule === 'report-center' && (
          <ModuleErrorBoundary moduleName="DOCVEIL Report Center">
            <ReportCenter />
          </ModuleErrorBoundary>
        )}
      </main>

      <footer className="no-print border-t border-[#DCE8F5] bg-white py-4 px-4 sm:px-6">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 text-xs text-[#64748B]">
          <span>
            DOCVEIL — Intelligent Digital Privacy Protection System · Local-First Browser
            Inspection
          </span>
          <button
            type="button"
            onClick={() => setHelpModalOpen(true)}
            className="font-medium text-[#0284C7] hover:underline"
          >
            Privacy, Honesty &amp; Technical Limitations
          </button>
        </div>
      </footer>

      <HelpPrivacyModal open={helpModalOpen} onClose={() => setHelpModalOpen(false)} />
    </div>
  );
};

export default function App() {
  return (
    <SessionProvider>
      <GmailProvider>
        <DocveilWorkspace />
      </GmailProvider>
    </SessionProvider>
  );
}
