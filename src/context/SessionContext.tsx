import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { ModuleId, ReportEntry } from '../types/docveil';

interface SessionContextValue {
  activeModule: ModuleId;
  setActiveModule: (module: ModuleId) => void;
  reportEntries: ReportEntry[];
  addReportEntry: (entry: Omit<ReportEntry, 'id' | 'createdAt'> & { id?: string; createdAt?: string }) => ReportEntry;
  demoMode: boolean;
  setDemoMode: (active: boolean) => void;
  sessionEpoch: number;
  clearSessionData: () => void;
  isOnline: boolean;
  registerCleanup: (key: string, fn: () => void) => void;
  unregisterCleanup: (key: string) => void;
  helpModalOpen: boolean;
  setHelpModalOpen: (open: boolean) => void;
}

const SessionContext = createContext<SessionContextValue | null>(null);

export const SessionProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [activeModule, setActiveModule] = useState<ModuleId>(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const mod = params.get('module');
      if (
        mod === 'document-shield' ||
        mod === 'metadata-shield' ||
        mod === 'qr-inspector' ||
        mod === 'report-center'
      ) {
        return mod;
      }
      if (params.get('autostart') === '1') {
        return 'document-shield';
      }
    }
    return 'home';
  });

  const [reportEntries, setReportEntries] = useState<ReportEntry[]>([]);
  const [demoMode, setDemoMode] = useState<boolean>(false);
  const [sessionEpoch, setSessionEpoch] = useState<number>(0);
  const [helpModalOpen, setHelpModalOpen] = useState<boolean>(false);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  const cleanupRegistryRef = useRef<Map<string, () => void>>(new Map());

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const registerCleanup = useCallback((key: string, fn: () => void) => {
    cleanupRegistryRef.current.set(key, fn);
  }, []);

  const unregisterCleanup = useCallback((key: string) => {
    cleanupRegistryRef.current.delete(key);
  }, []);

  const addReportEntry = useCallback(
    (entry: Omit<ReportEntry, 'id' | 'createdAt'> & { id?: string; createdAt?: string }): ReportEntry => {
      const fullEntry: ReportEntry = {
        ...entry,
        id:
          entry.id ??
          `dv-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        createdAt: entry.createdAt ?? new Date().toISOString(),
      };
      setReportEntries((prev) => [fullEntry, ...prev]);
      return fullEntry;
    },
    []
  );

  const clearSessionData = useCallback(() => {
    cleanupRegistryRef.current.forEach((fn) => {
      try {
        fn();
      } catch {
        // Ignore cleanup errors during forced session wipe
      }
    });
    setReportEntries([]);
    setDemoMode(false);
    setSessionEpoch((e) => e + 1);
  }, []);

  return (
    <SessionContext.Provider
      value={{
        activeModule,
        setActiveModule,
        reportEntries,
        addReportEntry,
        demoMode,
        setDemoMode,
        sessionEpoch,
        clearSessionData,
        isOnline,
        registerCleanup,
        unregisterCleanup,
        helpModalOpen,
        setHelpModalOpen,
      }}
    >
      {children}
    </SessionContext.Provider>
  );
};

export function useSession(): SessionContextValue {
  const ctx = useContext(SessionContext);
  if (!ctx) {
    throw new Error('useSession must be used inside SessionProvider.');
  }
  return ctx;
}
