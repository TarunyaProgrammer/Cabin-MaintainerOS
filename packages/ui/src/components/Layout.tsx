import React, { Suspense, useCallback, useEffect, useState } from 'react';
import { Outlet } from 'react-router-dom';
import { MotionConfig } from 'framer-motion';
import { AlertCircle, X } from 'lucide-react';
import { useInboxStore } from '../inbox-store';
import { useIssuesStore } from '../issues-store';
import { useCabinStore } from '../store';
import { useWorkspaceStore } from '../workspace-store';
import { ReviewTray } from './review-jobs/ReviewTray';
import { CommandPalette } from './shell/CommandPalette';
import { ShortcutsDialog } from './shell/ShortcutsDialog';
import { Sidebar } from './shell/Sidebar';
import { TopBar } from './shell/TopBar';
import { useSidebar } from './shell/useSidebar';
import { useShortcuts } from './shell/useShortcuts';

const useLiveData = () => {
  const hasToken = useCabinStore((state) => state.settings.hasGithubToken);

  useEffect(() => {
    const api = window.electronAPI;
    const workspace = useWorkspaceStore.getState();
    const offs = [
      api.onPendingReviewsUpdated((prs) => {
        useCabinStore.setState((state) =>
          state.errorSource === 'sync' ? { reviews: prs, error: null, errorSource: null } : { reviews: prs }
        );
      }),
      api.onSyncError((message) => useCabinStore.setState({ error: message, errorSource: 'sync' })),
      api.onInboxUpdated(useInboxStore.getState().applySnapshot),
      api.onIssuesUpdated(useIssuesStore.getState().applySnapshot),
      api.onWorkspaceUpdated(workspace.applyOverview),
      api.onActivityUpdated((activity) => useWorkspaceStore.setState({ activity })),
      api.onNotificationsUpdated((notifications) => useWorkspaceStore.setState({ notifications })),
    ];
    void useCabinStore.getState().loadSettings();
    void useInboxStore.getState().loadCached();
    void useIssuesStore.getState().loadCached();
    void workspace.loadCached();
    return () => offs.forEach((off) => off());
  }, []);

  useEffect(() => {
    if (!hasToken) return;
    void useInboxStore.getState().refresh();
    void useIssuesStore.getState().refresh();
    void useWorkspaceStore.getState().refresh();
  }, [hasToken]);
};

export const Layout: React.FC = () => {
  const { error, dismissError } = useCabinStore();
  const [overlay, setOverlay] = useState<'palette' | 'shortcuts' | null>(null);
  const openPalette = useCallback(() => setOverlay('palette'), []);
  const openShortcuts = useCallback(() => setOverlay('shortcuts'), []);

  const sidebar = useSidebar();

  useLiveData();
  useShortcuts({ onPalette: openPalette, onHelp: openShortcuts, onSidebar: sidebar.toggle });

  return (
    <MotionConfig reducedMotion="user">
      <div className="app-canvas h-screen w-screen overflow-hidden p-2">
        <div className="app-frame flex h-full rounded-[38px] p-2">
          <Sidebar {...sidebar} />
          <div className="flex min-w-0 flex-1 flex-col">
            <TopBar onSearch={openPalette} />
            {error && (
              <div role="alert" className="mx-6 mb-3 flex items-start gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-rose-700 select-text">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.5} aria-hidden />
                <span className="min-w-0 flex-1 break-words">{error}</span>
                <button type="button" onClick={dismissError} aria-label="Dismiss error" className="ui-icon-button !h-6 !w-6 !text-rose-700">
                  <X className="h-3.5 w-3.5" aria-hidden />
                </button>
              </div>
            )}
            <main className="tray-space min-h-0 flex-1 scroll-fade overflow-y-auto pb-3 pl-6 pr-3 pt-2">
              <Suspense fallback={<div role="status" className="sr-only">Loading…</div>}>
                <Outlet />
              </Suspense>
            </main>
          </div>
        </div>
        <ReviewTray />
        {overlay === 'palette' && <CommandPalette onClose={() => setOverlay(null)} onShortcuts={openShortcuts} />}
        {overlay === 'shortcuts' && <ShortcutsDialog onClose={() => setOverlay(null)} />}
      </div>
    </MotionConfig>
  );
};
