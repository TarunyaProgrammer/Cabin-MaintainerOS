import React from 'react';
import type { DiscussionSummary } from '@cabin/shared';
import { relativeAge } from '../../lib/inbox';
import type { Discussion } from '../../lib/discussion';
import { Markdown } from '../Markdown';

const VERDICTS: Record<string, string> = {
  APPROVED: 'approved',
  CHANGES_REQUESTED: 'requested changes',
  DISMISSED: 'was dismissed',
  COMMENTED: 'commented',
};

interface DiscussionTabProps {
  summary: DiscussionSummary | null;
  discussion: Discussion;
  error: string | null;
  now: number;
}

const Entry: React.FC<{ author: string; action: string; time?: string; now: number; body?: string }> = ({ author, action, time, now, body }) => (
  <li className="space-y-1.5 py-4 first:pt-0 last:pb-0">
    <p className="text-xs text-zinc-600">
      <span className="text-[13px] text-zinc-900">{author || 'Someone'}</span> {action}
      {time && <time dateTime={time}> {relativeAge(time, now)}</time>}
    </p>
    {body?.trim() && (
      <div className="max-w-[80ch] break-words">
        <Markdown>{body}</Markdown>
      </div>
    )}
  </li>
);

export const DiscussionTab: React.FC<DiscussionTabProps> = ({ summary, discussion: { reviews, questions }, error, now }) => {
  if (error || !summary) {
    return <p className="select-text break-words text-rose-700">The discussion could not be loaded. {error}</p>;
  }
  const open = summary.openConversations;
  return (
    <div className="space-y-6">
      <p className="text-zinc-700">
        {open === 0 ? 'No open conversations in the code' : `${open} open ${open === 1 ? 'conversation' : 'conversations'} in the code`}
        {summary.resolvedDiscussions > 0 && `, ${summary.resolvedDiscussions} resolved`}
      </p>
      {reviews.length > 0 && (
        <section aria-label="Reviews">
          <ul className="divide-y divide-zinc-200">
            {reviews.map((review, i) => (
              <Entry
                key={i}
                author={review.reviewer}
                action={VERDICTS[review.state] ?? review.state.toLowerCase()}
                time={review.submittedAt}
                now={now}
                body={review.body}
              />
            ))}
          </ul>
        </section>
      )}
      {questions.length > 0 && (
        <section aria-label="Questions" className="border-t border-zinc-200 pt-5">
          <h3 className="mb-3 text-[15px] text-zinc-900">Comments with a question</h3>
          <ul className="divide-y divide-zinc-200">
            {questions.map((question, i) => (
              <Entry key={i} author={question.author} action="asked" now={now} body={question.body} />
            ))}
          </ul>
        </section>
      )}
    </div>
  );
};
