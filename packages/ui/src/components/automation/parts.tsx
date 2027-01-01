import React from 'react';
import { AlertCircle } from 'lucide-react';

export const smallPrimary = 'ui-button-primary !px-3 !py-1.5 disabled:opacity-50';
export const smallSecondary = 'ui-button-secondary !px-3 !py-1.5 disabled:opacity-50';
export const listClass = 'ui-panel divide-y divide-zinc-200 overflow-hidden';

export const ErrorText: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <p role="alert" className="flex items-start gap-1.5 text-xs text-red-700 select-text">
    <AlertCircle className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden />
    <span className="min-w-0 break-words">{children}</span>
  </p>
);

export const Field: React.FC<{ label: string; hint?: string; children: React.ReactNode }> = ({
  label,
  hint,
  children,
}) => (
  <label className="block space-y-1">
    <span className="block text-xs font-semibold text-slate-700">{label}</span>
    {children}
    {hint && <span className="block text-xs text-slate-500">{hint}</span>}
  </label>
);

export const Switch: React.FC<{ checked: boolean; disabled: boolean; label: string; onChange: () => void }> = ({
  checked,
  disabled,
  label,
  onChange,
}) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={label}
    disabled={disabled}
    onClick={onChange}
    className={`relative h-5 w-9 shrink-0 rounded-full transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brandGreen disabled:opacity-50 ${
      checked ? 'bg-brandGreen' : 'bg-slate-400'
    }`}
  >
    <span
      className={`absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform ${
        checked ? 'translate-x-4' : ''
      }`}
    />
  </button>
);
