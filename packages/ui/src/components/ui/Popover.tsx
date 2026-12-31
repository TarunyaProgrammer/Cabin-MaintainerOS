import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

interface TriggerProps {
  ref: React.RefObject<HTMLButtonElement>;
  onClick: () => void;
  'aria-expanded': boolean;
  'aria-haspopup': 'menu' | 'dialog';
  'aria-controls'?: string;
}

interface PopoverProps {
  label: string;
  kind?: 'menu' | 'dialog';
  width?: number;
  align?: 'start' | 'end';
  trigger: (props: TriggerProps) => React.ReactNode;
  children: (close: () => void) => React.ReactNode;
}

const MARGIN = 8;
const FOCUSABLE = 'button:not(:disabled), input, textarea, select, a[href], [tabindex="0"]';

/** Rendered into the body, so scrolling panels cannot clip it. */
export const Popover: React.FC<PopoverProps> = ({
  label,
  kind = 'menu',
  width = 224,
  align = 'end',
  trigger,
  children,
}) => {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState<{ left: number; top: number; maxHeight: number } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);

  const close = useCallback((returnFocus = true) => {
    setOpen(false);
    setPlace(null);
    if (returnFocus) button.current?.focus();
  }, []);

  useLayoutEffect(() => {
    if (!open || !button.current || !panel.current) return;
    const anchor = button.current.getBoundingClientRect();
    const height = panel.current.offsetHeight;
    const left = align === 'end' ? anchor.right - width : anchor.left;
    const below = window.innerHeight - anchor.bottom - 2 * MARGIN;
    const above = anchor.top - 2 * MARGIN;
    const opensUp = height > below && above > below;
    const maxHeight = Math.max(120, opensUp ? above : below);
    setPlace({
      left: Math.max(MARGIN, Math.min(left, window.innerWidth - width - MARGIN)),
      top: opensUp ? anchor.top - MARGIN - Math.min(height, maxHeight) : anchor.bottom + MARGIN,
      maxHeight,
    });
  }, [open, align, width]);

  useEffect(() => {
    if (place) (panel.current?.querySelector<HTMLElement>(FOCUSABLE) ?? panel.current)?.focus();
  }, [place]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!panel.current?.contains(target) && !button.current?.contains(target)) close(false);
    };
    const onResize = () => close(false);
    document.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('resize', onResize);
    };
  }, [open, close]);

  const onKeyDown = (event: React.KeyboardEvent) => {
    // Row and page shortcuts must not react to keys used in here.
    event.stopPropagation();
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
      return;
    }
    if (event.key === 'Tab') {
      const stops = [...(panel.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])];
      const edge = event.shiftKey ? stops[0] : stops[stops.length - 1];
      if (event.target !== edge && stops.length > 0) return;
      event.preventDefault();
      (event.shiftKey ? stops[stops.length - 1] : stops[0])?.focus();
      return;
    }
    if (kind !== 'menu' || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    const entries = [...(panel.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]:not(:disabled)') ?? [])];
    if (entries.length === 0) return;
    event.preventDefault();
    const current = entries.indexOf(document.activeElement as HTMLElement);
    const next =
      event.key === 'Home' ? 0
      : event.key === 'End' ? entries.length - 1
      : (current + (event.key === 'ArrowDown' ? 1 : -1) + entries.length) % entries.length;
    entries[next].focus();
  };

  return (
    <>
      {trigger({
        ref: button,
        onClick: () => (open ? close() : setOpen(true)),
        'aria-expanded': open,
        'aria-haspopup': kind,
        'aria-controls': open ? id : undefined,
      })}
      {open &&
        createPortal(
          <div
            id={id}
            ref={panel}
            role={kind}
            aria-label={label}
            tabIndex={-1}
            onKeyDown={onKeyDown}
            style={{ width, left: place?.left ?? 0, top: place?.top ?? 0, maxHeight: place?.maxHeight }}
            className={`ui-popover fixed z-50 overflow-y-auto p-1.5 outline-none ${place ? '' : 'invisible'}`}
          >
            {children(close)}
          </div>,
          document.body
        )}
    </>
  );
};
