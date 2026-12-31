import type { WorkerLog } from '@cabin/shared';
import { safeExternalUrl } from './links';

export interface CheckRun {
  name: string;
  state: 'failed' | 'running' | 'attention' | 'passed' | 'skipped' | 'unknown';
  text: string;
  url: string | null;
}

const STATES: Record<string, [CheckRun['state'], string]> = {
  failure: ['failed', 'Failed'],
  error: ['failed', 'Failed'],
  timed_out: ['failed', 'Timed out'],
  cancelled: ['failed', 'Cancelled'],
  startup_failure: ['failed', 'Could not start'],
  action_required: ['attention', 'Waits for approval'],
  stale: ['attention', 'Never finished'],
  success: ['passed', 'Passed'],
  neutral: ['passed', 'Neutral'],
  skipped: ['skipped', 'Skipped'],
};
const ORDER: CheckRun['state'][] = ['failed', 'attention', 'running', 'unknown', 'passed', 'skipped'];

export const stepError = (logs: WorkerLog[], workerName: string): string | null => {
  const log = logs.find((entry) => entry.workerName === workerName);
  return log?.status === 'failed' ? log.error ?? 'Unknown error.' : null;
};

/** Check runs and commit statuses, failed ones first. */
export const checkRuns = (logs: WorkerLog[]): CheckRun[] => {
  const details = logs.find((log) => log.workerName === 'CIWorker')?.output?.details;
  if (!Array.isArray(details)) return [];
  return details
    // Stands for "there are no checks" and is not a check itself.
    .filter((detail) => detail.status !== 'unknown')
    .map((detail): CheckRun => {
      const unfinished = detail.type === 'commit_status' ? detail.status === 'pending' : detail.status !== 'completed';
      const [state, text] = unfinished
        ? (['running', detail.status === 'queued' ? 'Queued' : 'Running'] as const)
        : STATES[detail.conclusion] ?? ['unknown', 'Unknown'];
      return { name: detail.name, state, text, url: safeExternalUrl(detail.url) };
    })
    .sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state) || a.name.localeCompare(b.name));
};
