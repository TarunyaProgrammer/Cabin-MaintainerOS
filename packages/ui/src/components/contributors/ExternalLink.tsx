import React from 'react';

/** GitHub link that opens in the browser. */
export const ExternalLink: React.FC<{ url: string; label?: string; className?: string; children: React.ReactNode }> = ({
  url,
  label,
  className = '',
  children,
}) => (
  <a
    href={url}
    aria-label={label}
    onClick={(event) => {
      event.preventDefault();
      window.electronAPI.openExternal(url).catch(() => {});
    }}
    className={`rounded font-medium text-brandGreen underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-brandGreen ${className}`}
  >
    {children}
  </a>
);
