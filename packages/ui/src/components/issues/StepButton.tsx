import React from 'react';
import { ChevronDown } from 'lucide-react';
import type { IssueItem } from '@cabin/shared';
import { useIssuesStore } from '../../issues-store';
import { itemKey, relativeAge } from '../../lib/inbox';
import { followUpDraft, nextStep } from '../../lib/issues';
import { Popover } from '../ui/Popover';
import { assignIssue, useLimit } from './actions';

export const ClaimLoad: React.FC<{ login: string; item: IssueItem }> = ({ login, item }) => {
  const limit = useLimit(login, [item]);
  if (!limit) return null;
  return (
    <span className={limit.over ? 'text-amber-700' : ''}>
      has {limit.current} of {limit.max} issues
    </span>
  );
};

interface StepButtonsProps {
  item: IssueItem;
  now: number;
  className: string;
  /** Opens the reply box of the issue. */
  onReply: () => void;
}

/** The one fitting action for an issue that needs the user, as a button or a short menu. */
export const StepButtons: React.FC<StepButtonsProps> = ({ item, now, className, onReply }) => {
  const step = nextStep(item);
  if (!step) return null;

  if (step.type === 'reply') {
    return (
      <button type="button" onClick={onReply} aria-label={`Reply to #${item.number}`} className={className}>
        Reply
      </button>
    );
  }

  if (step.type === 'follow_up') {
    const ask = () => {
      const { replies, setReply } = useIssuesStore.getState();
      const key = itemKey(item);
      if (!replies[key]) setReply(key, followUpDraft(step.logins));
      onReply();
    };
    return (
      <Popover
        label={`Follow up on #${item.number}`}
        width={260}
        trigger={(props) => (
          <button type="button" {...props} aria-label={`Follow up on #${item.number}`} className={`${className} inline-flex items-center gap-1.5`}>
            Follow up
            <ChevronDown className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden />
          </button>
        )}
      >
        {(close) => (
          <>
            {!step.own && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  close();
                  ask();
                }}
                className="ui-menu-item"
              >
                Ask how it is going…
              </button>
            )}
            {step.logins.map((login) => (
              <button
                key={login}
                type="button"
                role="menuitem"
                onClick={() => {
                  close();
                  useIssuesStore.getState().ask({ items: [item], changes: [{ type: 'unassign', login }] });
                }}
                className="ui-menu-item"
              >
                <span className="truncate">Unassign @{login}…</span>
              </button>
            ))}
          </>
        )}
      </Popover>
    );
  }

  const [login] = step.logins;
  if (step.logins.length === 1) {
    return (
      <button type="button" onClick={() => assignIssue(item, login)} aria-label={`Assign @${login} to #${item.number}`} className={className}>
        <span className="block max-w-[11rem] truncate">Assign @{login}</span>
      </button>
    );
  }
  return (
    <Popover
      label={`People who asked for #${item.number}`}
      width={300}
      trigger={(props) => (
        <button type="button" {...props} aria-label={`Assign #${item.number}, ${step.logins.length} people asked`} className={`${className} inline-flex items-center gap-1.5`}>
          Assign
          <ChevronDown className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden />
        </button>
      )}
    >
      {(close) =>
        step.logins.map((requester) => {
          const request = item.requests.find((other) => other.login === requester);
          return (
            <button
              key={requester}
              type="button"
              role="menuitem"
              onClick={() => {
                close();
                assignIssue(item, requester);
              }}
              className="ui-menu-item !block"
            >
              <span className="block truncate text-zinc-900">Assign @{requester}</span>
              <span className="block text-xs text-zinc-600">
                {request && `asked ${relativeAge(request.requestedAt, now)}, `}
                <ClaimLoad login={requester} item={item} />
              </span>
            </button>
          );
        })
      }
    </Popover>
  );
};
