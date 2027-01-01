import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { AppNotification, ItemRef } from '@cabin/shared';
import { useContributorsStore } from './contributors-store';
import { useInboxStore } from './inbox-store';
import { useIssuesStore } from './issues-store';
import { pageOf } from './lib/activity';
import { itemKey, needsMaintainer } from './lib/inbox';
import { openOnGitHub } from './lib/github';
import { countByRepository, orderRepositories, repoId, isHidden } from './lib/repos';
import { mergeUpNext } from './lib/issues';
import { issuePath } from './lib/routes';
import { splitSnoozed } from './lib/snooze';
import { useWorkspaceStore } from './workspace-store';

export const useNow = (interval = 30_000): number => {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), interval);
    return () => clearInterval(timer);
  }, [interval]);
  return now;
};

/** Content size of an element in whole pixels, zero until it is measured. */
export const useSize = (): [React.RefCallback<HTMLElement>, { width: number; height: number }] => {
  const [element, setElement] = useState<HTMLElement | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    if (!element) return;
    const observer = new ResizeObserver(([{ contentRect }]) =>
      setSize({ width: Math.floor(contentRect.width), height: Math.floor(contentRect.height) })
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  return [setElement, size];
};

const NO_ITEMS: never[] = [];

/** Inbox items without the snoozed ones, and what needs the user among them. */
export const useInboxItems = () => {
  const now = useNow();
  const items = useInboxStore((state) => state.snapshot?.items) ?? NO_ITEMS;
  const snoozes = useWorkspaceStore((state) => state.snoozes);
  return useMemo(() => {
    const { active, snoozed } = splitSnoozed(items, snoozes, now);
    const needsYou = active.filter((item) => needsMaintainer(item.nextAction));
    return { items, active, snoozed, needsYou, needsYouByRepo: countByRepository(needsYou) };
  }, [items, snoozes, now]);
};

/** Everything that waits for the user, pull requests and issues, the most urgent first. */
export const useUpNext = () => {
  const { needsYou } = useInboxItems();
  const issues = useIssuesStore((state) => state.snapshot?.items) ?? NO_ITEMS;
  return useMemo(() => mergeUpNext(needsYou, issues), [needsYou, issues]);
};

/** Owned repositories in the user's order, split by whether they are hidden. */
export const useRepositories = () => {
  const repositories = useWorkspaceStore((state) => state.overview?.repositories) ?? NO_ITEMS;
  const prefs = useWorkspaceStore((state) => state.prefs);
  return useMemo(() => {
    const ordered = orderRepositories(repositories, prefs);
    return {
      visible: ordered.filter((repo) => !isHidden(prefs, repoId(repo))),
      hidden: ordered.filter((repo) => isHidden(prefs, repoId(repo))),
      prefs,
    };
  }, [repositories, prefs]);
};

export const refreshEverything = (): void => {
  void useInboxStore.getState().refresh(true);
  void useIssuesStore.getState().refresh(true);
  void useWorkspaceStore.getState().refresh(true);
  void useWorkspaceStore.getState().refreshActivity();
};

/** Loads people, their claims and the limits, and keeps them up to date while a page shows them. */
export const useContributorData = (): void => {
  useEffect(() => {
    void useContributorsStore.getState().load();
    return window.electronAPI.onContributorsUpdated(useContributorsStore.getState().receive);
  }, []);
};

/** Shows a pull request in the inbox and an issue on its page; what is in neither list opens on GitHub. */
export const useOpenItem = () => {
  const navigate = useNavigate();
  return (ref: ItemRef, startAction = false, page = `/issues/${ref.number}`) => {
    const key = itemKey(ref);
    if (useInboxStore.getState().snapshot?.items.some((item) => itemKey(item) === key)) {
      useInboxStore.getState().requestItem({ key, startAction });
      navigate('/inbox');
    } else if (useIssuesStore.getState().snapshot?.items.some((item) => itemKey(item) === key)) {
      navigate(issuePath(ref));
    } else {
      openOnGitHub(`${ref.owner}/${ref.repo}`, page);
    }
  };
};

/** Opens what a notification is about, and marks it as read. */
export const useOpenNotification = () => {
  const navigate = useNavigate();
  const openItem = useOpenItem();
  return (notification: AppNotification) => {
    const { id, read, kind, ref } = notification;
    if (!read) void useWorkspaceStore.getState().markRead([id]);
    if (kind === 'claim_requested') navigate(issuePath(ref));
    else openItem(ref, false, pageOf(notification) ?? undefined);
  };
};

export const unreadCount = (notifications: AppNotification[]): number =>
  notifications.filter((notification) => !notification.read).length;
