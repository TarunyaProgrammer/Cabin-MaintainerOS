import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { refreshEverything, useOpenItem } from '../../hooks';
import { NAVIGATION } from './navigation';

const CHORD_MS = 1200;

const isTyping = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement &&
  target.matches('input:not([type=checkbox], [type=radio]), textarea, select, [contenteditable]');

interface ShortcutHandlers {
  onPalette: () => void;
  onHelp: () => void;
  onSidebar: () => void;
}

/** App-wide keys and the commands of the application menu. */
export const useShortcuts = ({ onPalette, onHelp, onSidebar }: ShortcutHandlers): void => {
  const navigate = useNavigate();
  const openItem = useOpenItem();
  const handlers = useRef({ onPalette, onHelp, onSidebar, navigate, openItem });
  handlers.current = { onPalette, onHelp, onSidebar, navigate, openItem };

  useEffect(() => {
    const runCommand = (command: string) => {
      // A dialog holds the user's decision; leaving the page would drop it silently.
      if (document.querySelector('dialog[open], [aria-modal="true"]')) return;
      if (command === 'palette') handlers.current.onPalette();
      else if (command === 'refresh') refreshEverything();
      else if (command === 'settings') handlers.current.navigate('/settings');
      else if (command.startsWith('go:')) {
        const entry = NAVIGATION[Number(command.slice(3)) - 1];
        if (entry) handlers.current.navigate(entry.to);
      }
    };

    // The application menu owns these keys when it exists; the page only fills in without it.
    const hasMenu = typeof window.electronAPI.onCommand === 'function';
    const offCommand = hasMenu ? window.electronAPI.onCommand(runCommand) : undefined;
    const offNavigate = window.electronAPI.onNavigate?.((ref) => handlers.current.openItem(ref));

    let chordUntil = 0;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key === 'b') {
        event.preventDefault();
        handlers.current.onSidebar();
        return;
      }
      if ((event.metaKey || event.ctrlKey) && !event.altKey && !hasMenu) {
        const command = { k: 'palette', r: 'refresh', ',': 'settings' }[event.key];
        if (command) {
          event.preventDefault();
          runCommand(command);
        }
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey || isTyping(event.target)) return;
      if ((event.target as Element | null)?.closest?.('dialog, [aria-modal="true"], [role="menu"], [role="dialog"]')) return;

      if (event.timeStamp < chordUntil) {
        chordUntil = 0;
        const entry = NAVIGATION.find((item) => item.key === event.key.toLowerCase());
        if (entry) {
          event.preventDefault();
          event.stopImmediatePropagation();
          handlers.current.navigate(entry.to);
        }
      } else if (event.key === 'g' && !event.repeat) {
        chordUntil = event.timeStamp + CHORD_MS;
      } else if (event.key === '?') {
        event.preventDefault();
        handlers.current.onHelp();
      }
    };
    // Capture: the second key of a chord must not reach the single-key shortcuts of a page.
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      offCommand?.();
      offNavigate?.();
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, []);
};
