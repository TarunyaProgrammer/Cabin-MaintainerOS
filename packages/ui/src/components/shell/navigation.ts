import {
  CircleDot,
  FolderGit2,
  GitPullRequest,
  History as HistoryIcon,
  Inbox as InboxIcon,
  LayoutDashboard,
  Settings as SettingsIcon,
  Users,
  Zap,
  type LucideIcon,
} from 'lucide-react';

export interface NavigationEntry {
  name: string;
  to: string;
  icon: LucideIcon;
  /** Second key of the "g" shortcut. */
  key: string;
  /** Title of the page, when it differs from the name. */
  title?: string;
}

/**
 * The only place that lists the pages. The sidebar, the page title, the command palette, the
 * "g" shortcuts and the numbered menu commands (go:1 is the first entry) all follow this order.
 */
export const NAVIGATION: readonly NavigationEntry[] = [
  { name: 'Dashboard', title: 'Workspace', to: '/dashboard', icon: LayoutDashboard, key: 'd' },
  { name: 'Inbox', to: '/inbox', icon: InboxIcon, key: 'i' },
  { name: 'Issues', to: '/issues', icon: CircleDot, key: 'u' },
  { name: 'Review Queue', title: 'Review queue', to: '/queue', icon: GitPullRequest, key: 'q' },
  { name: 'Repositories', to: '/repos', icon: FolderGit2, key: 'r' },
  { name: 'Contributors', to: '/contributors', icon: Users, key: 'c' },
  { name: 'Automation', to: '/automation', icon: Zap, key: 'a' },
  { name: 'History', title: 'Review history', to: '/history', icon: HistoryIcon, key: 'h' },
  { name: 'Settings', to: '/settings', icon: SettingsIcon, key: 's' },
];

export const pageTitle = (pathname: string): string => {
  const entry = NAVIGATION.find((item) => pathname === item.to || pathname.startsWith(`${item.to}/`));
  if (entry) return entry.title ?? entry.name;
  return pathname.startsWith('/review/') ? 'Review' : '';
};
