import React, { useState } from 'react';
import { Check, Copy, Loader2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { WeeklyReport } from '@cabin/shared';
import { useCabinStore } from '../../store';
import { localDay } from '../../lib/automation';
import { errorMessage } from '../../lib/errors';
import { Markdown } from '../Markdown';
import { ErrorText, Field, smallSecondary } from './parts';
import { RepositoryPicker } from './RepositoryPicker';

/** The app denies all permission requests, so the clipboard API may be blocked. */
const copyText = async (text: string): Promise<void> => {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const field = document.createElement('textarea');
    field.value = text;
    field.style.position = 'fixed';
    field.style.opacity = '0';
    document.body.append(field);
    field.select();
    const copied = document.execCommand('copy');
    field.remove();
    if (!copied) throw new Error('The report could not be copied.');
  }
};

export const WeeklyReportTab: React.FC = () => {
  const hasToken = useCabinStore((state) => state.settings.hasGithubToken);
  const [from, setFrom] = useState(() => localDay(new Date(), -6));
  const [to, setTo] = useState(() => localDay(new Date()));
  const [repositories, setRepositories] = useState<string[]>([]);
  const [report, setReport] = useState<WeeklyReport | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setRunning(true);
    setError(null);
    setCopied(false);
    try {
      setReport(await window.electronAPI.createWeeklyReport({ from, to, repositories }));
    } catch (err) {
      setReport(null);
      setError(errorMessage(err));
    } finally {
      setRunning(false);
    }
  };

  const copy = async () => {
    try {
      await copyText(report!.markdown);
      setCopied(true);
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  return (
    <div className="space-y-5">
      <form onSubmit={create} className="space-y-3">
        <div className="grid max-w-md grid-cols-2 gap-3">
          <Field label="From">
            <input
              type="date"
              required
              max={to}
              value={from}
              onChange={(e) => setFrom(e.target.value)}
              className="ui-input !py-2 w-full"
            />
          </Field>
          <Field label="To">
            <input
              type="date"
              required
              min={from}
              value={to}
              onChange={(e) => setTo(e.target.value)}
              className="ui-input !py-2 w-full"
            />
          </Field>
        </div>
        <div className="max-w-md">
          <RepositoryPicker value={repositories} onChange={setRepositories} />
        </div>
        <button
          type="submit"
          disabled={running || !hasToken}
          className="ui-button-primary flex items-center gap-1.5 disabled:opacity-50"
        >
          {running && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}
          {running ? 'Reading GitHub…' : 'Create report'}
        </button>
        {!hasToken && (
          <p className="text-xs text-slate-600">
            The report needs a GitHub token.{' '}
            <Link to="/settings" className="font-semibold text-brandGreen underline">
              Add one in Settings
            </Link>
          </p>
        )}
        {error && <ErrorText>{error}</ErrorText>}
      </form>

      {report && (
        <section aria-label="Report" className="space-y-3" aria-busy={running}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="min-w-0 flex-1 text-xs text-slate-600">
              Private repositories are included. Check the report before you post it in public.
            </p>
            <button type="button" onClick={copy} className={`${smallSecondary} flex items-center gap-1.5`}>
              {copied ? <Check className="h-3.5 w-3.5" aria-hidden /> : <Copy className="h-3.5 w-3.5" aria-hidden />}
              <span role="status">{copied ? 'Copied' : 'Copy Markdown'}</span>
            </button>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white px-5 py-4 break-words [&_code]:!text-xs [&_table]:!text-xs">
            <Markdown>{report.markdown}</Markdown>
          </div>
        </section>
      )}
    </div>
  );
};
