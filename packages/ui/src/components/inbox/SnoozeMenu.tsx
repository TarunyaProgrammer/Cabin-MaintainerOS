import React, { useState } from 'react';
import type { InboxItem } from '@cabin/shared';
import { repositoryName } from '../../lib/inbox';
import { formatUntil, snoozePresets, toLocalInput } from '../../lib/snooze';
import { useWorkspaceStore } from '../../workspace-store';
import { Popover } from '../ui/Popover';

interface SnoozeMenuProps {
  item: InboxItem;
  className: string;
  children: React.ReactNode;
  onSnoozed?: () => void;
}

export const SnoozeMenu: React.FC<SnoozeMenuProps> = ({ item, className, children, onSnoozed }) => {
  const snooze = useWorkspaceStore((state) => state.snooze);
  const [custom, setCustom] = useState<string | null>(null);
  const now = Date.now();
  const name = `snooze ${repositoryName(item)} #${item.number}`;
  const customTime = custom ? new Date(custom).getTime() : NaN;

  const apply = (until: Date, close: () => void) => {
    close();
    setCustom(null);
    void snooze(item, until.toISOString()).then((saved) => {
      if (saved) onSnoozed?.();
    });
  };

  return (
    <Popover
      label="Snooze until"
      kind="dialog"
      width={260}
      trigger={(props) => (
        <button type="button" {...props} title="Snooze" aria-label={typeof children === 'string' ? `${children}, ${name}` : name} className={className}>
          {children}
        </button>
      )}
    >
      {(close) => (
        <>
          <p className="px-3 pb-1 pt-2 text-xs text-zinc-600">Hide until, or until new commits arrive</p>
          {snoozePresets(now).map((preset) => (
            <button key={preset.id} type="button" onClick={() => apply(preset.until, close)} className="ui-menu-item justify-between">
              {preset.label}
              <span className="text-xs text-zinc-600">{formatUntil(preset.until.toISOString(), now)}</span>
            </button>
          ))}
          {custom === null ? (
            <button type="button" onClick={() => setCustom(toLocalInput(new Date(now + 3 * 86_400_000)))} className="ui-menu-item">
              Pick a date…
            </button>
          ) : (
            <form
              className="space-y-2 p-2"
              onSubmit={(event) => {
                event.preventDefault();
                if (customTime > Date.now()) apply(new Date(customTime), close);
              }}
            >
              <input
                type="datetime-local"
                autoFocus
                aria-label="Snooze until"
                value={custom}
                min={toLocalInput(new Date(now))}
                onChange={(event) => setCustom(event.target.value)}
                className="ui-input w-full"
              />
              <button type="submit" disabled={!(customTime > now)} className="ui-button-primary w-full">
                Snooze
              </button>
            </form>
          )}
        </>
      )}
    </Popover>
  );
};
