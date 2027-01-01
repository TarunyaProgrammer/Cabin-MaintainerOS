import React from 'react';
import type { DesktopTrigger } from '@cabin/shared';
import { useWorkspaceStore } from '../workspace-store';

const KINDS: Record<DesktopTrigger, { name: string; detail: string }> = {
  needs_reply: { name: 'Comment that needs your reply', detail: 'Someone asks you something in a comment or a review.' },
  new_pull_request: { name: 'New pull request', detail: 'Someone opens a pull request on one of your repositories.' },
  ci_needs_approval: { name: 'CI needs approval', detail: 'Workflow runs of a contributor wait for you.' },
  ready_to_merge: { name: 'Ready to merge', detail: 'Approved, checks passed and no conflicts.' },
  claim_requested: { name: 'Issue requested', detail: 'Someone asks to work on an issue nobody is assigned to.' },
  contributor_updated: { name: 'Contributor pushed changes', detail: 'New commits on a pull request you were waiting for.' },
  new_comment: { name: 'Any comment', detail: 'Someone writes on an issue or a pull request.' },
  review_submitted: { name: 'Review', detail: 'Someone else reviews a pull request.' },
  review_comment: { name: 'Review comment', detail: 'Someone comments on a line of code.' },
  new_issue: { name: 'New issue', detail: 'Someone opens an issue.' },
  issue_closed: { name: 'Issue closed', detail: 'Someone else closes an issue.' },
  pull_request_merged: { name: 'Pull request merged', detail: 'Someone else merges a pull request.' },
  pull_request_closed: { name: 'Pull request closed', detail: 'Someone else closes a pull request without merging it.' },
};

const DEFAULT_QUIET = { from: 22, to: 8 };
const HOURS = Array.from({ length: 24 }, (_, hour) => hour);
const hourName = (hour: number): string => new Date(2000, 0, 1, hour).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

export const NotificationSettings: React.FC = () => {
  const { desktopNotifications, quietHours } = useWorkspaceStore((state) => state.prefs);
  const updatePrefs = useWorkspaceStore((state) => state.updatePrefs);

  const toggle = (kind: DesktopTrigger) =>
    void updatePrefs(({ desktopNotifications: kinds }) => ({
      desktopNotifications: kinds.includes(kind) ? kinds.filter((other) => other !== kind) : [...kinds, kind],
    }));

  const hourSelect = (edge: 'from' | 'to', label: string) =>
    quietHours && (
      <label className="flex items-center gap-2 text-zinc-700">
        {label}
        <select
          value={quietHours[edge]}
          onChange={(event) => {
            const hour = Number(event.target.value);
            void updatePrefs((prefs) => ({ quietHours: { ...(prefs.quietHours ?? DEFAULT_QUIET), [edge]: hour } }));
          }}
          className="ui-input !py-1.5"
        >
          {HOURS.map((hour) => (
            <option key={hour} value={hour}>
              {hourName(hour)}
            </option>
          ))}
        </select>
      </label>
    );

  return (
    <section aria-labelledby="notifications-title" className="ui-panel space-y-5 p-7">
      <div>
        <h2 id="notifications-title" className="ui-section-title">
          Desktop notifications
        </h2>
        <p className="mt-0.5 text-zinc-600">Everything is always listed under the bell. Changes are saved right away.</p>
      </div>
      <ul className="space-y-3">
        {(Object.keys(KINDS) as DesktopTrigger[]).map((kind) => (
          <li key={kind}>
            <label className="flex cursor-pointer items-start gap-3">
              <input
                type="checkbox"
                checked={desktopNotifications.includes(kind)}
                onChange={() => toggle(kind)}
                className="ui-focus mt-0.5 h-4 w-4 shrink-0"
              />
              <span>
                <span className="block text-zinc-900">{KINDS[kind].name}</span>
                <span className="block text-xs text-zinc-600">{KINDS[kind].detail}</span>
              </span>
            </label>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3 border-t border-zinc-300 pt-5">
        <label className="flex cursor-pointer items-center gap-3 text-zinc-900">
          <input
            type="checkbox"
            checked={quietHours !== null}
            onChange={() => void updatePrefs((prefs) => ({ quietHours: prefs.quietHours ? null : DEFAULT_QUIET }))}
            className="ui-focus h-4 w-4"
          />
          Quiet hours
        </label>
        {hourSelect('from', 'From')}
        {hourSelect('to', 'to')}
      </div>
    </section>
  );
};
