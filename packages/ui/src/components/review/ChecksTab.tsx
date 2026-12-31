import React from 'react';
import { ArrowUpRight, Check, CircleDashed, Clock, Minus, X, type LucideIcon } from 'lucide-react';
import type { WorkerLog } from '@cabin/shared';
import type { CheckRun } from '../../lib/checks';

const ICONS: Record<CheckRun['state'], LucideIcon> = {
  failed: X,
  attention: Clock,
  running: CircleDashed,
  passed: Check,
  skipped: Minus,
  unknown: Minus,
};

export const ChecksTab: React.FC<{ checks: CheckRun[]; logs: WorkerLog[]; error: string | null }> = ({ checks, logs, error }) => (
  <div className="space-y-6">
    {error ? (
      <p className="select-text break-words text-rose-700">The checks could not be loaded. {error}</p>
    ) : checks.length === 0 ? (
      <p className="text-zinc-600">No checks have run on the newest commit.</p>
    ) : (
      <ul className="divide-y divide-zinc-200">
        {checks.map(({ name, state, text, url }, i) => {
          const Icon = ICONS[state];
          return (
            <li key={i} className={`flex h-11 items-center gap-3 ${state === 'failed' ? 'text-rose-700' : ''}`}>
              <Icon className="h-4 w-4 shrink-0" strokeWidth={1.5} aria-hidden />
              <span className="min-w-0 flex-1 truncate" title={name}>
                {name}
              </span>
              <span className={state === 'failed' ? '' : 'text-zinc-600'}>{text}</span>
              {url ? (
                <button
                  type="button"
                  onClick={() => void window.electronAPI.openExternal(url).catch(console.error)}
                  aria-label={`Open the log of ${name}`}
                  title="Open the log"
                  className="ui-icon-button"
                >
                  <ArrowUpRight className="h-4 w-4" strokeWidth={1.4} aria-hidden />
                </button>
              ) : (
                <span className="w-8" />
              )}
            </li>
          );
        })}
      </ul>
    )}
    {logs.length > 0 && (
      <details className="border-t border-zinc-200 pt-4">
        <summary className="ui-focus w-fit cursor-pointer rounded text-zinc-900">How this page was loaded</summary>
        <ul className="mt-3 space-y-1 font-mono text-xs text-zinc-700">
          {logs.map((log) => (
            <li key={log.workerName} className={`flex flex-wrap justify-between gap-x-4 ${log.status === 'failed' ? 'text-rose-700' : ''}`}>
              <span>{log.workerName}</span>
              <span className="min-w-0 select-text break-words">
                {log.status === 'success' ? `${log.durationMs} ms` : `failed: ${log.error ?? 'unknown error'}`}
              </span>
            </li>
          ))}
        </ul>
      </details>
    )}
  </div>
);
