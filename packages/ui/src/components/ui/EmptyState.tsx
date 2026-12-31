import React from 'react';

interface EmptyStateProps {
  icon: React.ElementType;
  title: string;
  detail?: React.ReactNode;
  children?: React.ReactNode;
  /** For use inside a panel that already has a surface. */
  bare?: boolean;
  role?: 'alert' | 'status';
}

export const EmptyState: React.FC<EmptyStateProps> = ({ icon: Icon, title, detail, children, bare, role }) => (
  <div
    role={role}
    className={
      bare
        ? 'flex h-full flex-col items-start justify-center gap-2'
        : 'ui-panel mx-auto flex max-w-lg flex-col items-center gap-3 px-10 py-12 text-center'
    }
  >
    <span className="ui-disc h-10 w-10">
      <Icon className="h-[18px] w-[18px]" strokeWidth={1.4} aria-hidden />
    </span>
    <h2 className="text-[17px] font-normal text-zinc-900">{title}</h2>
    {detail && <div className="max-w-[46ch] break-words text-[13px] text-zinc-600 select-text">{detail}</div>}
    {children && <div className="flex flex-wrap gap-2 pt-1">{children}</div>}
  </div>
);
