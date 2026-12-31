import React from 'react';
import { NavLink } from 'react-router-dom';
import { KeyRound, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { useInboxItems } from '../../hooks';
import { useIssuesStore } from '../../issues-store';
import { useCabinStore } from '../../store';
import { useWorkspaceStore } from '../../workspace-store';
import { AutomationCount } from '../automation/AutomationCount';
import { Avatar } from '../ui/Avatar';
import { NAVIGATION } from './navigation';
import type { SidebarState } from './useSidebar';

const Mark: React.FC = () => (
  <svg viewBox="0 0 28 24" className="h-6 w-7 shrink-0" aria-hidden>
    <path d="M14 1 27 15h-5.4L14 6.8 6.4 15H1z" fill="currentColor" />
    <path d="M6 18h16v5h-5.6v-2.6h-4.8V23H6z" fill="currentColor" />
  </svg>
);

const Account: React.FC<{ expanded: boolean }> = ({ expanded }) => {
  const viewer = useWorkspaceStore((state) => state.overview?.viewer);
  const hasToken = useCabinStore((state) => state.settings.hasGithubToken);
  const layout = `flex items-center gap-3 px-5 pb-5 ${expanded ? '' : 'justify-center'}`;
  if (viewer) {
    return (
      <div className={layout} title={`@${viewer.login}`}>
        <Avatar login={viewer.login} url={viewer.avatarUrl} size={36} />
        <span className={expanded ? 'min-w-0 truncate text-zinc-800' : 'sr-only'}>{viewer.name || viewer.login}</span>
      </div>
    );
  }
  if (hasToken) return null;
  return (
    <div className={layout}>
      <NavLink to="/settings" title="Connect GitHub" className="ui-focus flex items-center gap-3 rounded-full text-zinc-700 hover:text-zinc-900">
        <span className="flex h-9 w-9 items-center justify-center rounded-full border border-dashed border-zinc-500">
          <KeyRound className="h-4 w-4" strokeWidth={1.4} aria-hidden />
        </span>
        <span className={expanded ? '' : 'sr-only'}>Connect GitHub</span>
      </NavLink>
    </div>
  );
};

const badge = (expanded: boolean, isActive: boolean) =>
  `ui-count ${expanded ? 'ml-auto' : 'absolute -right-0.5 -top-0.5'} ${isActive ? '!bg-onInk !text-ink' : ''} ${
    isActive && !expanded ? 'ring-1 ring-ink' : ''
  }`;

export const Sidebar: React.FC<SidebarState> = ({ expanded, canExpand, toggle }) => {
  const hasToken = useCabinStore((state) => state.settings.hasGithubToken);
  const { needsYou } = useInboxItems();
  const issueCount = useIssuesStore((state) => state.snapshot?.items.filter((item) => item.stage === 'needs_you').length ?? 0);
  const counts: Record<string, number> = hasToken ? { '/inbox': needsYou.length, '/issues': issueCount } : {};
  const ToggleIcon = expanded ? PanelLeftClose : PanelLeftOpen;
  const toggleLabel = expanded ? 'Collapse sidebar' : 'Expand sidebar';

  return (
    <aside
      className={`flex shrink-0 flex-col overflow-hidden rounded-[30px] bg-surface/90 transition-[width] duration-200 ease-out ${
        expanded ? 'w-[200px]' : 'w-[76px]'
      }`}
    >
      {/* The macOS window buttons sit in the first 40 pixels. */}
      <div className={`drag flex shrink-0 items-center gap-2.5 pb-2 pt-12 text-ink ${expanded ? 'pl-6 pr-3' : 'flex-col'}`}>
        <Mark />
        {expanded && <span className="text-[17px] tracking-[-0.01em]">Cabin</span>}
        {canExpand && (
          <button
            type="button"
            onClick={toggle}
            aria-expanded={expanded}
            aria-label={toggleLabel}
            title={`${toggleLabel} (⌘B)`}
            className={`ui-icon-button ${expanded ? 'ml-auto' : 'mt-1'}`}
          >
            <ToggleIcon className="h-[18px] w-[18px]" strokeWidth={1.35} aria-hidden />
          </button>
        )}
      </div>

      <nav aria-label="Pages" className="flex min-h-0 flex-1 flex-col justify-center overflow-y-auto overflow-x-hidden px-2.5 py-3">
        <ul className="my-auto space-y-1">
          {NAVIGATION.map((entry) => (
            <li key={entry.to}>
              <NavLink
                to={entry.to}
                title={expanded ? undefined : entry.name}
                className={({ isActive }) =>
                  `ui-focus relative flex h-11 items-center gap-3 rounded-full px-3.5 transition-colors ${expanded ? '' : 'mx-auto w-11 justify-center'} ${
                    isActive ? 'bg-ink text-onInk' : 'text-zinc-700 hover:bg-zinc-900/[0.06] hover:text-zinc-900'
                  }`
                }
              >
                {({ isActive }) => (
                  <>
                    <entry.icon className="h-[19px] w-[19px] shrink-0" strokeWidth={1.35} aria-hidden />
                    <span className={expanded ? 'truncate' : 'sr-only'}>{entry.name}</span>
                    {counts[entry.to] > 0 && (
                      <span className={badge(expanded, isActive)}>
                        {counts[entry.to]}
                        <span className="sr-only"> need you</span>
                      </span>
                    )}
                    {entry.to === '/automation' && <AutomationCount className={badge(expanded, isActive)} />}
                  </>
                )}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>

      <Account expanded={expanded} />
    </aside>
  );
};
