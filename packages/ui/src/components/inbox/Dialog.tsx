import React, { useId, useLayoutEffect, useRef } from 'react';

interface DialogProps {
  title: string;
  /** For charts and tables. */
  wide?: boolean;
  onClose: () => void;
  footer: React.ReactNode;
  children: React.ReactNode;
}

/** The native modal dialog keeps focus inside and returns it to the opener when it closes. */
export const Dialog: React.FC<DialogProps> = ({ title, wide, onClose, footer, children }) => {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  // Without this, Tab passes through the page body between the last and the first control.
  const wrapFocus = (event: React.KeyboardEvent<HTMLDialogElement>) => {
    if (event.key !== 'Tab') return;
    const first = event.currentTarget.querySelector<HTMLElement>('h2');
    const last = [...event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled)')].pop();
    if (event.target !== (event.shiftKey ? first : last)) return;
    event.preventDefault();
    (event.shiftKey ? last : first)?.focus();
  };

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onKeyDown={wrapFocus}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      className={`ui-dialog m-auto ${wide ? 'w-[min(60rem,calc(100vw-2rem))]' : 'w-[min(36rem,calc(100vw-2rem))]'} max-h-[calc(100vh-3rem)] ui-popover !rounded-panel p-0 backdrop:bg-ink/30 open:flex open:flex-col overflow-hidden`}
    >
      <h2
        id={titleId}
        tabIndex={0}
        autoFocus
        className="shrink-0 px-6 pt-5 pb-3 text-xl font-normal tracking-[-0.01em] text-zinc-900 outline-none"
      >
        {title}
      </h2>
      <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-5 space-y-4 text-[13px] leading-relaxed select-text">
        {children}
      </div>
      <div className="shrink-0 flex flex-wrap items-center justify-end gap-2 border-t border-line px-6 py-4">
        {footer}
      </div>
    </dialog>
  );
};
