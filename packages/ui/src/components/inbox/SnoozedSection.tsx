import React, { useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import type { InboxItem } from '@cabin/shared';
import { repositoryName } from '../../lib/inbox';
import { formatUntil } from '../../lib/snooze';
import { useWorkspaceStore } from '../../workspace-store';

export const SnoozedSection: React.FC<{ snoozed: { item: InboxItem; until: string }[]; now: number }> = ({ snoozed, now }) => {
  const [open, setOpen] = useState(false);
  const unsnooze = useWorkspaceStore((state) => state.unsnooze);
  if (snoozed.length === 0) return null;
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <section aria-labelledby="inbox-snoozed">
      <h2 id="inbox-snoozed" className="mb-2">
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="ui-focus ui-section-title flex items-center gap-2 rounded-lg">
          <Chevron className="h-4 w-4" strokeWidth={1.4} aria-hidden />
          Snoozed
          <span className="text-[13px] tabular-nums text-zinc-600">{snoozed.length}</span>
        </button>
      </h2>
      {open && (
        <ul className="ui-panel divide-y divide-zinc-200 px-5 py-1">
          {snoozed.map(({ item, until }) => (
            <li key={`${item.repo}#${item.number}`} className="flex items-center gap-4 py-3">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-zinc-900">
                  <bdi>{item.title}</bdi>
                </span>
                <span className="block truncate text-xs text-zinc-600">
                  {repositoryName(item)} #{item.number}, back {formatUntil(until, now)}
                </span>
              </span>
              <button
                type="button"
                onClick={() => void unsnooze(item)}
                aria-label={`Bring back ${repositoryName(item)} #${item.number}`}
                className="ui-button-secondary !px-4 !py-1.5"
              >
                Bring back
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};
