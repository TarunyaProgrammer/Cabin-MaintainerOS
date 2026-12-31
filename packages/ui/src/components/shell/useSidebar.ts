import { useCallback, useEffect, useState } from 'react';

const COLLAPSED_KEY = 'cabin.sidebarCollapsed';
/** Below this width labels would take the space of the page, so the sidebar is always a rail. */
const ROOM_FOR_LABELS = '(min-width: 1100px)';

export interface SidebarState {
  expanded: boolean;
  /** False in a narrow window, where only the rail fits. */
  canExpand: boolean;
  toggle: () => void;
}

export const useSidebar = (): SidebarState => {
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(COLLAPSED_KEY) === 'true');
  const [canExpand, setCanExpand] = useState(() => window.matchMedia(ROOM_FOR_LABELS).matches);

  useEffect(() => {
    const query = window.matchMedia(ROOM_FOR_LABELS);
    const update = () => setCanExpand(query.matches);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);

  const toggle = useCallback(() => {
    if (!window.matchMedia(ROOM_FOR_LABELS).matches) return;
    setCollapsed((current) => {
      localStorage.setItem(COLLAPSED_KEY, String(!current));
      return !current;
    });
  }, []);

  return { expanded: canExpand && !collapsed, canExpand, toggle };
};
