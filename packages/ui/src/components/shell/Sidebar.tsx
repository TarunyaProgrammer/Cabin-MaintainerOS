import React from 'react';
import { NavLink } from 'react-router-dom';
import { KeyRound, SlidersHorizontal } from 'lucide-react';
import { useInboxItems } from '../../hooks';
import { useCabinStore } from '../../store';
import { useWorkspaceStore } from '../../workspace-store';
import { AutomationCount } from '../automation/AutomationCount';
import { Avatar } from '../ui/Avatar';
import { NAVIGATION } from './navigation';

const Mark: React.FC = () => (
  <svg viewBox="0 0 28 24" className="h-6 w-7 shrink-0" aria-hidden>
    <path d="M14 1 27 15h-5.4L14 6.8 6.4 15H1z" fill="currentColor" />
    <path d="M6 18h16v5h-5.6v-2.6h-4.8V23H6z" fill="currentColor" />
  </svg>
);

const Account: React.FC = () => {
  const viewer = useWorkspaceStore((state) => state.overview?.viewer);
  const hasToken = useCabinStore((state) => state.settings.hasGithubToken);
  const name = viewer?.name || viewer?.login;
  return (
    <div className="flex flex-col items-center gap-2 px-2 pb-5 text-center">
      {viewer ? (
        <>
          <Avatar login={viewer.login} url={viewer.avatarUrl} size={56} className="max-wide:!h-10 max-wide:!w-10" />
          <span className="sr-only wide:not-sr-only wide:block wide:max-w-full wide:truncate text-zinc-800" title={`@${viewer.login}`}>
            {name}
          </span>
        </>
      ) : (
        !hasToken && (
          <NavLink to="/settings" className="ui-focus flex flex-col items-center gap-2 rounded-2xl p-1 text-zinc-700 hover:text-zinc-900">
            <span className="flex h-10 w-10 items-center justify-center rounded-full border border-dashed border-zinc-500">
              <KeyRound className="h-4 w-4" strokeWidth={1.4} aria-hidden />
            </span>
            <span className="sr-only wide:not-sr-only">Connect GitHub</span>
          </NavLink>
        )
      )}
      <NavLink to="/settings" aria-label="Open settings" title="Settings" className="ui-icon-button">
        <SlidersHorizontal className="h-4 w-4" strokeWidth={1.4} aria-hidden />
      </NavLink>
    </div>
  );
};

export const Sidebar: React.FC = () => {
  const hasToken = useCabinStore((state) => state.settings.hasGithubToken);
  const { needsYou } = useInboxItems();
  const inboxCount = hasToken ? needsYou.length : 0;

  return (
    <aside className="flex w-[76px] shrink-0 flex-col overflow-hidden rounded-[30px] bg-surface/90 wide:w-[192px]">
      {/* The macOS window buttons sit in the first 40 pixels. */}
      <div className="drag flex shrink-0 items-center justify-center gap-2.5 px-4 pb-2 pt-12 text-ink">
        <Mark />
        <span className="hidden text-[17px] tracking-[-0.01em] wide:inline">Cabin</span>
      </div>

      <nav aria-label="Pages" className="flex min-h-0 flex-1 flex-col justify-center overflow-y-auto px-2.5 py-3">
        <ul className="my-auto space-y-1">
          {NAVIGATION.map((entry) => (
            <li key={entry.to}>
              <NavLink
                to={entry.to}
                title={entry.name}
                className={({ isActive }) =>
                  `ui-focus relative flex h-11 items-center justify-center gap-3 rounded-full px-3.5 transition-colors wide:justify-start ${
                    isActive ? 'bg-ink text-onInk' : 'text-zinc-700 hover:bg-zinc-900/[0.06] hover:text-zinc-900'
                  }`
                }
              >
                {({ isActive }) => (
                  <>
                    <entry.icon className="h-[19px] w-[19px] shrink-0" strokeWidth={1.35} aria-hidden />
                    <span className="sr-only wide:not-sr-only wide:truncate">{entry.name}</span>
                    {entry.to === '/inbox' && inboxCount > 0 && (
                      <span
                        className={`ui-count absolute -top-0.5 right-0 wide:static wide:ml-auto ${
                          isActive ? '!bg-onInk !text-ink' : ''
                        }`}
                      >
                        {inboxCount}
                        <span className="sr-only"> need you</span>
                      </span>
                    )}
                    {entry.to === '/automation' && <AutomationCount inverted={isActive} />}
                  </>
                )}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>

      <Account />
    </aside>
  );
};
