import React, { createContext, useContext } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { safeExternalUrl } from '../lib/links';

const InsideLink = createContext(false);

const ExternalAnchor: React.FC<{ href: string; children: React.ReactNode }> = ({ href, children }) => (
  <a
    href={href}
    title={href}
    draggable={false}
    className="text-zinc-900 underline underline-offset-2"
    onClick={(e) => {
      e.preventDefault();
      window.electronAPI.openExternal(href).catch(console.error);
    }}
    onAuxClick={(e) => e.preventDefault()}
  >
    {children}
  </a>
);

const MarkdownLink: React.FC<{ href?: string; children?: React.ReactNode }> = ({ href, children }) => {
  const url = safeExternalUrl(href);
  if (!url) return <span>{children}</span>;
  return (
    <InsideLink.Provider value={true}>
      <ExternalAnchor href={url}>{children}</ExternalAnchor>
    </InsideLink.Provider>
  );
};

// Loading a remote image would tell its host that the maintainer opened this PR.
const MarkdownImage: React.FC<{ src?: unknown; alt?: string }> = ({ src, alt }) => {
  const insideLink = useContext(InsideLink);
  const url = safeExternalUrl(typeof src === 'string' ? src : null);
  const label = alt?.trim() || 'image';
  if (!url || insideLink) return <span>{label}</span>;
  return <ExternalAnchor href={url}>{label}</ExternalAnchor>;
};

const components: Components = {
  a: ({ href, children }) => <MarkdownLink href={href}>{children}</MarkdownLink>,
  img: ({ src, alt }) => <MarkdownImage src={src} alt={alt} />,
  p: ({ children }) => <p className="mb-2 leading-relaxed">{children}</p>,
  h1: ({ children }) => <h2 className="text-base font-bold text-zinc-900 mt-5 mb-2 pl-0.5">{children}</h2>,
  h2: ({ children }) => <h3 className="text-sm font-bold text-zinc-900 mt-4 mb-2 pl-0.5">{children}</h3>,
  h3: ({ children }) => <h4 className="text-xs font-bold text-zinc-850 mt-3 mb-1 pl-0.5">{children}</h4>,
  ul: ({ children }) => <ul className="ml-4 list-disc pl-1 mb-2">{children}</ul>,
  ol: ({ children, start }) => <ol start={start} className="ml-4 list-decimal pl-1 mb-2">{children}</ol>,
  blockquote: ({ children }) => (
    <blockquote className="border-l-2 border-zinc-200 pl-3 my-2 text-zinc-500">{children}</blockquote>
  ),
  pre: ({ children }) => (
    <pre className="bg-zinc-50 border border-zinc-200 p-3 rounded-lg overflow-x-auto font-mono text-xs my-2 select-text [&_code]:bg-transparent [&_code]:p-0 [&_code]:text-inherit">
      {children}
    </pre>
  ),
  code: ({ children }) => (
    <code className="bg-zinc-150 px-1 py-0.5 rounded font-mono text-xs text-zinc-900 select-text">{children}</code>
  ),
  table: ({ children }) => (
    <div className="overflow-x-auto my-2">
      <table className="border-collapse text-xs">{children}</table>
    </div>
  ),
  th: ({ children, style }) => (
    <th style={style} className="border border-zinc-200 bg-zinc-50 px-2 py-1 font-bold">{children}</th>
  ),
  td: ({ children, style }) => <td style={style} className="border border-zinc-200 px-2 py-1">{children}</td>,
};

/** Renders untrusted Markdown. Raw HTML is shown as text and only https links are active. */
export const Markdown: React.FC<{ children: string }> = ({ children }) => {
  if (!children) return null;
  return (
    <div className="markdown-content select-text leading-relaxed text-zinc-700 text-[13px]">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        urlTransform={(url) => safeExternalUrl(url) ?? ''}
        components={components}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
};
