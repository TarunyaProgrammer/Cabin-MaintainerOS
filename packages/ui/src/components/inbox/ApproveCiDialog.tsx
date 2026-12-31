import React from 'react';
import { ExternalLink, ShieldAlert } from 'lucide-react';
import type { InboxItem } from '@cabin/shared';
import { revealHiddenCharacters } from '../../lib/inbox';
import { openPullRequest } from './open-pull-request';
import { Dialog } from './Dialog';
import { PullSummary } from './PullSummary';

interface ApproveCiDialogProps {
  item: InboxItem;
  onConfirm: () => void;
  onClose: () => void;
}

const FileList: React.FC<{ files: string[] }> = ({ files }) => (
  <ul className="space-y-1 font-mono text-xs break-all">
    {files.map((file) => (
      <li key={file}>{revealHiddenCharacters(file)}</li>
    ))}
  </ul>
);

export const ApproveCiDialog: React.FC<ApproveCiDialogProps> = ({ item, onConfirm, onClose }) => {
  const otherFiles = item.files.filter((file) => !item.sensitiveFiles.includes(file));
  const runs = item.runsAwaitingApproval.length;

  return (
    <Dialog
      title={`Approve ${runs} workflow ${runs === 1 ? 'run' : 'runs'}?`}
      onClose={onClose}
      footer={
        <>
          <button
            type="button"
            onClick={() => openPullRequest(item, '/files')}
            className="ui-button-secondary ui-focus inline-flex items-center gap-2 mr-auto"
          >
            <ExternalLink className="h-3.5 w-3.5" aria-hidden />
            Read the diff on GitHub
          </button>
          <button type="button" onClick={onClose} className="ui-button-secondary ui-focus">
            Cancel
          </button>
          <button type="button" onClick={onConfirm} className="ui-button-primary ui-focus">
            Approve and run CI
          </button>
        </>
      }
    >
      <PullSummary item={item} />
      <p>
        Approving runs {item.author}'s code on your CI machines: their build scripts, their tests and anything those
        start. Read the changes first. This approves only the commit shown above, not later pushes.
      </p>

      {item.filesTruncated && (
        <p role="note" className="rounded-xl bg-amber-50 border border-amber-200 px-4 py-3 text-amber-900">
          This list is incomplete: it shows {item.files.length} of {item.changedFileCount} changed files. Risky files
          may be missing here, so check the full diff on GitHub.
        </p>
      )}

      {item.sensitiveFiles.length > 0 ? (
        <section className="rounded-xl bg-amber-50 border border-amber-200 px-4 py-3 text-amber-900 space-y-2">
          <h3 className="flex items-center gap-2 font-semibold">
            <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden />
            Read {item.sensitiveFiles.length === 1 ? 'this file' : `these ${item.sensitiveFiles.length} files`} first
          </h3>
          <p>They can change what CI runs, what gets installed or what gets released.</p>
          <FileList files={item.sensitiveFiles} />
        </section>
      ) : (
        !item.filesTruncated && (
          <p>
            No workflow, install or release files are changed. Other files, such as tests, still run in CI.
          </p>
        )
      )}

      {otherFiles.length > 0 && (
        <section className="space-y-2">
          <h3 className="font-semibold text-slate-900">
            {item.sensitiveFiles.length > 0 ? 'Other changed files' : 'Changed files'} ({otherFiles.length})
          </h3>
          <FileList files={otherFiles} />
        </section>
      )}
    </Dialog>
  );
};
