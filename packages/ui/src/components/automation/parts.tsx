import React from 'react';
import { AlertCircle } from 'lucide-react';

export const smallPrimary = 'ui-button-primary !px-3 !py-1.5 disabled:opacity-50';
export const smallSecondary = 'ui-button-secondary !px-3 !py-1.5 disabled:opacity-50';
export const listClass = 'divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white';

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
