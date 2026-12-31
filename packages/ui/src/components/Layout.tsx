import React from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import { 
  Inbox as InboxIcon,
  LayoutDashboard, 
  GitPullRequest, 
  Database, 
  History as HistoryIcon, 
  Settings as SettingsIcon,
  AlertCircle,
  X,
  Users,
  Zap
} from 'lucide-react';
import { useCabinStore } from '../store';
import { useInboxStore } from '../inbox-store';
import { countNeedsMaintainer } from '../lib/inbox';
import { AutomationCount } from './automation/AutomationCount';

export const Layout: React.FC = () => {
  const { settings, error, dismissError } = useCabinStore();
  const inboxItems = useInboxStore((state) => state.snapshot?.items);
  const inboxCount = settings.hasGithubToken ? countNeedsMaintainer(inboxItems ?? []) : 0;

  React.useEffect(() => {
    const offUpdated = window.electronAPI.onPendingReviewsUpdated((prs) => {
      useCabinStore.setState((state) =>
        state.errorSource === 'sync' ? { reviews: prs, error: null, errorSource: null } : { reviews: prs }
      );
    });
    const offError = window.electronAPI.onSyncError((message) => {
      useCabinStore.setState({ error: message, errorSource: 'sync' });
    });
    const offInbox = window.electronAPI.onInboxUpdated(useInboxStore.getState().applySnapshot);
    void useInboxStore.getState().loadCached();
    return () => {
      offInbox();
      offUpdated();
      offError();
    };
  }, []);

  const navigation = [
    { name: 'Inbox', to: '/inbox', icon: InboxIcon, count: inboxCount },
    { name: 'Dashboard', to: '/dashboard', icon: LayoutDashboard },
    { name: 'Review Queue', to: '/queue', icon: GitPullRequest },
    { name: 'Contributors', to: '/contributors', icon: Users },
    { name: 'Repositories', to: '/repos', icon: Database },
    { name: 'History', to: '/history', icon: HistoryIcon },
    { name: 'Automation', to: '/automation', icon: Zap },
    { name: 'Settings', to: '/settings', icon: SettingsIcon },
  ];

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-appBg text-slate-700 font-sans">
      {/* Sidebar navigation */}
      <aside className="w-20 lg:w-64 shrink-0 border-r border-appBorder bg-white flex flex-col justify-between select-none">
        <div>
          {/* Windows Titlebar / macOS traffic lights spacer */}
          <div className="h-14 flex items-center px-6 pt-3 drag">
            <span className="hidden lg:inline text-[13px] font-bold text-slate-800 tracking-wide uppercase">Cabin</span>
          </div>

          <nav className="mt-4 px-4 space-y-1.5">
            {navigation.map((item) => (
              <NavLink
                key={item.name}
                to={item.to}
                title={item.name}
                className={({ isActive }) =>
                  `relative flex items-center justify-center lg:justify-start gap-3 px-3 lg:px-4 py-3 text-xs font-semibold rounded-2xl transition-all duration-200 ${
                    isActive 
                      ? 'bg-brandGreenLight text-brandGreen shadow-[0_4px_12px_rgba(15,118,110,0.05)] border-transparent' 
                      : 'text-slate-500 hover:bg-slate-50 hover:text-slate-900'
                  }`
                }
              >
                <item.icon className="h-4.5 w-4.5 shrink-0" />
                <span className="sr-only lg:not-sr-only">{item.name}</span>
                {!!item.count && (
                  <span className="absolute right-0 top-0 lg:static lg:ml-auto min-w-5 h-5 px-1.5 inline-flex items-center justify-center rounded-full bg-brandGreen text-white text-xs font-semibold tabular-nums">
                    {item.count}
                    <span className="sr-only"> need you</span>
                  </span>
                )}
                <item.icon className="h-4.5 w-4.5" />
                <span>{item.name}</span>
                {item.to === '/automation' && <AutomationCount />}
              </NavLink>
            ))}
          </nav>
        </div>

        {/* Footer info */}
        <div className="p-5 items-center lg:items-stretch border-t border-appBorder flex flex-col gap-1.5 bg-slate-50/50">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-500">
            <div className={`h-2.5 w-2.5 rounded-full ${settings.hasGithubToken ? 'bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.3)]' : 'bg-amber-500 shadow-[0_0_8px_rgba(245,158,11,0.3)]'}`} />
            <span className="sr-only lg:not-sr-only">{settings.hasGithubToken ? 'GitHub Connected' : 'Missing Token'}</span>
          </div>
          <span className="hidden lg:block text-[9px] text-slate-400 font-mono overflow-hidden text-ellipsis whitespace-nowrap">
            {settings.workspacePath || 'No workspace'}
          </span>
        </div>
      </aside>

      {/* Main Content Pane */}
      <main className="flex-1 min-w-0 flex flex-col overflow-hidden relative">
        {/* Error Banner */}
        {error && (
          <div role="alert" className="bg-red-50 border-b border-red-100 px-6 py-2.5 flex items-center gap-2.5 text-xs text-red-700 select-text">
            <AlertCircle className="h-4.5 w-4.5 text-red-500 shrink-0" />
            <span className="flex-1 min-w-0 break-words">{error}</span>
            <button
              type="button"
              onClick={dismissError}
              aria-label="Dismiss error"
              className="p-1 rounded hover:bg-red-100 transition-colors shrink-0"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
        
        {/* Sub-page content */}
        <div className="flex-1 overflow-y-auto px-5 lg:px-10 py-8">
          <Outlet />
        </div>
      </main>
    </div>
  );
};
