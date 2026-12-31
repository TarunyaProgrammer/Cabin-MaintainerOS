import React, { useEffect, useRef } from 'react';

interface ConfirmDialogProps {
  title: string;
  confirmLabel: string;
  confirmDisabled?: boolean;
  onConfirm: () => void;
  onClose: () => void;
  children: React.ReactNode;
}

/** Without this, Tab leaves the last control for the window itself before it returns. */
const wrapFocus = (event: React.KeyboardEvent<HTMLDialogElement>) => {
  if (event.key !== 'Tab') return;
  const controls = [...event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), input, a[href]')];
  const edge = event.shiftKey ? controls[0] : controls[controls.length - 1];
  if (document.activeElement !== edge) return;
  event.preventDefault();
  (event.shiftKey ? controls[controls.length - 1] : controls[0]).focus();
};

/** The native modal dialog makes the page behind it inert, closes on Escape and gives focus back. */
export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  title,
  confirmLabel,
  confirmDisabled = false,
  onConfirm,
  onClose,
  children,
}) => {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  return (
    <dialog
      ref={ref}
      aria-labelledby="confirm-title"
      onKeyDown={wrapFocus}
      onCancel={(event) => {
        event.preventDefault();
        ref.current?.close();
        onClose();
      }}
      className="w-[440px] max-w-[calc(100vw-2rem)] rounded-2xl border border-slate-200 bg-appSurface p-5 text-xs text-slate-700 shadow-xl backdrop:bg-slate-900/40"
    >
      <h2 id="confirm-title" className="text-sm font-semibold text-slate-900">
        {title}
      </h2>
      <div className="mt-2 space-y-3 leading-relaxed">{children}</div>
      <div className="mt-5 flex justify-end gap-2">
        <button
          type="button"
          className="ui-button-secondary !px-4 !py-2"
          onClick={() => {
            ref.current?.close();
            onClose();
          }}
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={confirmDisabled}
          className="ui-button-primary !px-4 !py-2 disabled:cursor-not-allowed disabled:opacity-50"
          onClick={() => {
            ref.current?.close();
            onConfirm();
          }}
        >
          {confirmLabel}
        </button>
      </div>
    </dialog>
  );
};
