import type { IssueItem } from '@cabin/shared';
import { useContributorsStore } from '../../contributors-store';
import { useIssuesStore } from '../../issues-store';
import { itemKey } from '../../lib/inbox';
import { checkLimit, type LimitCheck } from '../../lib/issues';

const limitFor = (login: string, items: IssueItem[]): LimitCheck | null => {
  const { snapshot, policy } = useContributorsStore.getState();
  return checkLimit(login, items, {
    contributors: snapshot?.contributors ?? [],
    issues: useIssuesStore.getState().snapshot?.items ?? [],
    policy,
  });
};

/** For rendering: follows the people list, the limits and the issues. */
export const useLimit = (login: string, items: IssueItem[]): LimitCheck | null => {
  useContributorsStore((state) => state.snapshot);
  useContributorsStore((state) => state.policy);
  useIssuesStore((state) => state.snapshot);
  return limitFor(login, items);
};

/** Assigns at once while the person is within the limit, and asks otherwise or after a refusal. */
export const assignIssue = (item: IssueItem, login: string): void => {
  const { apply, ask, results } = useIssuesStore.getState();
  const last = results[itemKey(item)];
  const refused = last && !last.ok && last.type === 'assign';
  const change = { type: 'assign' as const, login, overrideLimit: false };
  if (limitFor(login, [item])?.over || refused) ask({ items: [item], changes: [change] });
  else void apply([item], [change]);
};
