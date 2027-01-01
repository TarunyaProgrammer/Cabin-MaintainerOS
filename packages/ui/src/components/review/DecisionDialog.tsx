import React, { useState } from 'react';
import type { AiToolId, ItemRef } from '@cabin/shared';
import { mention } from '../../lib/draft';
import { errorMessage } from '../../lib/errors';
import {
  chosenPoints,
  fullBody,
  isOutdatedError,
  isSelected,
  leftOut,
  pointsOf,
  pointText,
  submitProblem,
  suggestedBody,
  toSubmission,
  unwritten,
  type CommentEdits,
  type CommentSource,
  type Decision,
  type Point,
  type Submission,
} from '../../lib/review-comment';
import { plural } from '../../lib/review-jobs';
import { RewriteWithAi, useAiWriter, WriteWithAi } from '../ai/AiWriter';
import { Quote } from '../ai/FindingCard';
import { Dialog } from '../inbox/Dialog';
import { Markdown } from '../Markdown';

const DECISIONS: Record<Decision, { name: string; note: string }> = {
  APPROVE: { name: 'Approve', note: 'Posted as an approving review' },
  REQUEST_CHANGES: { name: 'Request changes', note: 'Posted as a review that asks for changes' },
  COMMENT: { name: 'Comment', note: 'Posted without a decision' },
};

const Place: React.FC<{ point: Point }> = ({ point }) => (
  <span className="min-w-0 break-all font-mono text-xs text-zinc-700">
    {point.file}
    {point.line ? `:${point.line}` : ''}
  </span>
);

interface PointRowProps {
  point: Point;
  edits: CommentEdits;
  disabled: boolean;
  onChange: (patch: Partial<CommentEdits>) => void;
}

const PointRow: React.FC<PointRowProps> = ({ point, edits, disabled, onChange }) => {
  const selected = isSelected(point, edits);
  const text = pointText(point, edits);
  const name = `${point.file}${point.line ? `:${point.line}` : ''}`;
  return (
    <li className="py-3 first:pt-0 last:pb-0">
      <label className="flex cursor-pointer items-center gap-3">
        <input
          type="checkbox"
          checked={selected}
          disabled={disabled}
          aria-label={`Post the comment on ${name}`}
          onChange={() => onChange({ selected: { ...edits.selected, [point.id]: !selected } })}
          className="ui-focus h-4 w-4 shrink-0"
        />
        <Place point={point} />
        <span className="ml-auto shrink-0 text-xs text-zinc-600">
          {[point.severity === 'low' && 'check this first', !point.onLine && 'added to the text above'].filter(Boolean).join(', ')}
        </span>
      </label>
      {selected ? (
        <textarea
          aria-label={`Comment on ${name}`}
          value={text}
          maxLength={10_000}
          readOnly={disabled}
          onChange={(event) => onChange({ texts: { ...edits.texts, [point.id]: event.target.value } })}
          className="ui-input ui-grow ml-7 mt-1.5 block w-[calc(100%-1.75rem)] select-text !py-2"
        />
      ) : (
        <p className="ml-7 mt-1 line-clamp-2 break-words text-zinc-600">{text}</p>
      )}
    </li>
  );
};

/** The posted result: the main comment, then every comment under the line it belongs to. */
const Preview: React.FC<{ body: string; chosen: Point[] }> = ({ body, chosen }) => {
  const text = fullBody(body, chosen);
  const onLines = chosen.filter((point) => point.onLine);
  return (
    <div className="space-y-4">
      <div className="min-h-24 rounded-2xl border border-zinc-300 px-4 pb-1 pt-3">
        {text ? <Markdown>{text}</Markdown> : <p className="pb-2 text-zinc-600">No text</p>}
      </div>
      {onLines.map((point) => (
        <div key={point.id} className="overflow-hidden rounded-2xl border border-zinc-300">
          <div className="space-y-2 bg-zinc-100 px-4 py-3">
            <Place point={point} />
            {point.quote && <Quote code={point.quote} plain />}
          </div>
          <div className="px-4 pb-1 pt-3">
            <Markdown>{point.text}</Markdown>
          </div>
        </div>
      ))}
    </div>
  );
};

export interface DecisionDialogProps {
  author: string;
  itemRef: ItemRef;
  tool?: AiToolId;
  initial: Decision;
  source: CommentSource | null;
  /** A ready text for one purpose. It is posted as a plain comment. */
  request?: string;
  /** True when somebody asked something that has no answer yet. */
  hasQuestion: boolean;
  edits: CommentEdits;
  onEdit: (patch: Partial<CommentEdits>) => void;
  /** Rejects when the decision was not accepted; everything is then kept. */
  onSubmit: (decision: Decision, submission: Submission) => Promise<void>;
  onReviewAgain: () => void;
  onClose: () => void;
}

export const DecisionDialog: React.FC<DecisionDialogProps> = ({
  author,
  itemRef,
  tool,
  initial,
  source,
  request,
  hasQuestion,
  edits,
  onEdit,
  onSubmit,
  onReviewAgain,
  onClose,
}) => {
  const [decision, setDecision] = useState(initial);
  const [preview, setPreview] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const points = pointsOf(source);
  const chosen = chosenPoints(points, edits);
  const suggestion = request ?? suggestedBody(decision, author, source, chosen);
  const body = edits.body ?? suggestion;
  const setBody = (text: string) => onEdit({ body: text === suggestion ? null : text });
  const writer = useAiWriter({ ref: itemRef, kind: 'pull_comment', tool, text: body, onText: setBody });
  const problem = submitProblem(decision, body, chosen);
  const busy = submitting || writer.busy;
  const onLines = chosen.filter((point) => point.onLine).length;
  const skipped = request === undefined ? leftOut(source) : 0;
  const nothingAgreed = source !== null && source.findings.length === 0 && source.comments === null && tool === undefined;

  const send = async () => {
    if (busy || problem) return;
    setSubmitting(true);
    setError(null);
    try {
      await onSubmit(decision, toSubmission(body, chosen, source?.headSha ?? null));
    } catch (err) {
      setError(errorMessage(err));
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      title={mention(author) ? `What ${author} will see` : 'What will be posted'}
      wide
      onConfirm={() => void send()}
      onClose={() => {
        if (!submitting) onClose();
      }}
      footer={
        <>
          {error && (
            <div role="alert" className="flex basis-full flex-wrap items-center gap-x-4 gap-y-2 text-rose-700">
              <p className="min-w-0 flex-1 select-text break-words">Not sent: {error.replace(/^Not sent: /, '')}</p>
              {source && isOutdatedError(error) && (
                <button type="button" onClick={onReviewAgain} className="ui-button-secondary !px-4 !py-1.5">
                  Review again
                </button>
              )}
            </div>
          )}
          <p className="mr-auto text-xs text-zinc-600">
            {problem ??
              `${DECISIONS[decision].note}${onLines > 0 ? `, with ${plural(onLines, 'comment')} in the code` : ''}.`}
          </p>
          <button type="button" disabled={submitting} onClick={onClose} className="ui-button-secondary">
            Cancel
          </button>
          <button type="button" disabled={busy || problem !== null} onClick={() => void send()} title="⌘ Enter" className="ui-button-primary">
            {submitting ? 'Sending…' : DECISIONS[decision].name}
          </button>
        </>
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        {request === undefined && (
          <div role="group" aria-label="Decision" className="ui-segmented">
            {(Object.keys(DECISIONS) as Decision[]).map((option) => (
              <button key={option} type="button" disabled={submitting} aria-pressed={decision === option} onClick={() => setDecision(option)}>
                {DECISIONS[option].name}
              </button>
            ))}
          </div>
        )}
        <div role="group" aria-label="Editor" className="ui-segmented ml-auto">
          <button type="button" aria-pressed={!preview} onClick={() => setPreview(false)}>
            Write
          </button>
          <button type="button" aria-pressed={preview} onClick={() => setPreview(true)}>
            Preview
          </button>
        </div>
      </div>

      {source?.outdated && request === undefined && (
        <p className="text-amber-700">
          New commits arrived after this review.{' '}
          <button type="button" disabled={submitting} onClick={onReviewAgain} className="ui-focus rounded underline underline-offset-4">
            Review again
          </button>
        </p>
      )}

      {preview ? (
        <Preview body={body} chosen={chosen} />
      ) : (
        <>
          <div className="space-y-2">
            <textarea
              aria-label="Comment, in Markdown"
              readOnly={busy}
              value={body}
              maxLength={60_000}
              onChange={(event) => setBody(event.target.value)}
              placeholder="Write a comment"
              className="ui-input ui-grow block min-h-[7.5rem] w-full select-text"
            />
            <div className="flex flex-wrap items-start justify-between gap-x-4 px-1">
              <div className="min-w-0 flex-1">
                {source || request !== undefined ? (
                  <RewriteWithAi writer={writer} text={body} />
                ) : (
                  <WriteWithAi writer={writer} text={body} hasQuestion={hasQuestion} />
                )}
              </div>
              {edits.body !== null && !busy && suggestion.trim() !== '' && (
                <button type="button" onClick={() => onEdit({ body: null })} className="ui-text-button my-2">
                  Back to the suggested text
                </button>
              )}
            </div>
          </div>
          {nothingAgreed && <p className="text-zinc-600">No finding was reported by two tools, so nothing is suggested here.</p>}
          {request === undefined && source?.comments === null && unwritten(source).length > 0 && (
            <p className="text-zinc-600">
              {skipped > 0 && `The text leaves out ${plural(skipped, 'finding')}. `}
              This review was made by an older version. Run it again to get comments for the lines.
            </p>
          )}
          {points.length > 0 && (
            <section aria-labelledby="points-title" className="border-t border-zinc-200 pt-4">
              <h3 id="points-title" className="mb-3 text-[15px] text-zinc-900">
                Comments in the code
              </h3>
              <ul className="divide-y divide-zinc-200">
                {points.map((point) => (
                  <PointRow key={point.id} point={point} edits={edits} disabled={submitting} onChange={onEdit} />
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </Dialog>
  );
};
