import React, { useEffect, useState } from 'react';
import { Pencil, X } from 'lucide-react';
import type { WritingStyle } from '@cabin/shared';
import { errorMessage } from '../../lib/errors';
import { applyProposal, cleanStyle, MAX_EXAMPLE_LENGTH, MAX_INSTRUCTIONS_LENGTH, sameStyle } from '../../lib/writing-style';
import { plural } from '../../lib/review-jobs';
import { Ring } from '../review-jobs/JobIcon';

const Example: React.FC<{ text: string; onChange: (text: string) => void; onRemove: () => void }> = ({ text, onChange, onRemove }) => {
  const [editing, setEditing] = useState(false);
  return (
    <li className="flex items-start gap-2 py-2.5 first:pt-0 last:pb-0">
      {editing ? (
        <textarea
          autoFocus
          aria-label="Example"
          value={text}
          maxLength={MAX_EXAMPLE_LENGTH}
          onChange={(event) => onChange(event.target.value)}
          onBlur={() => setEditing(false)}
          className="ui-input ui-grow block min-w-0 flex-1 select-text !py-2"
        />
      ) : (
        <p className="min-w-0 flex-1 select-text whitespace-pre-wrap break-words pt-1.5 text-zinc-800">{text}</p>
      )}
      {!editing && (
        <button type="button" onClick={() => setEditing(true)} aria-label={`Edit the example "${text.slice(0, 40)}"`} title="Edit" className="ui-icon-button">
          <Pencil className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden />
        </button>
      )}
      <button type="button" onClick={onRemove} aria-label={`Remove the example "${text.slice(0, 40)}"`} title="Remove" className="ui-icon-button">
        <X className="h-4 w-4" strokeWidth={1.5} aria-hidden />
      </button>
    </li>
  );
};

export const WritingStyleSettings: React.FC = () => {
  const [saved, setSaved] = useState<WritingStyle | null>(null);
  const [style, setStyle] = useState<WritingStyle>({ instructions: '', examples: [] });
  const [work, setWork] = useState<'loading' | 'learning' | 'saving' | null>('loading');
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const attempt = async (kind: NonNullable<typeof work>, action: () => Promise<void>, failure: string) => {
    setWork(kind);
    setMessage(null);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(`${failure} ${errorMessage(err)}`);
    } finally {
      setWork(null);
    }
  };

  const load = () =>
    attempt(
      'loading',
      async () => {
        const current = await window.electronAPI.getWritingStyle();
        setSaved(current);
        setStyle(current);
      },
      'Your writing style could not be loaded.'
    );

  useEffect(() => {
    void load();
  }, []);

  const change = (patch: Partial<WritingStyle>) => {
    setMessage(null);
    setStyle((current) => ({ ...current, ...patch }));
  };

  const learn = () =>
    attempt(
      'learning',
      async () => {
        const proposal = await window.electronAPI.learnWritingStyle();
        if (proposal.examples.length === 0) {
          setMessage('No fitting comments of yours were found on GitHub.');
          return;
        }
        setStyle((current) => applyProposal(current, proposal));
        setMessage(`Found ${plural(proposal.examples.length, 'comment')}. Remove what does not sound like you, then save.`);
      },
      'Nothing was learned.'
    );

  const save = () =>
    attempt(
      'saving',
      async () => {
        const stored = await window.electronAPI.saveWritingStyle(cleanStyle(style));
        setSaved(stored);
        setStyle(stored);
        setMessage('Saved.');
      },
      'Not saved.'
    );

  const changed = saved !== null && !sameStyle(saved, style);

  return (
    <section aria-labelledby="writing-title" className="ui-panel space-y-5 p-7">
      <div>
        <h2 id="writing-title" className="ui-section-title">
          How you write
        </h2>
        <p className="mt-0.5 text-zinc-600">
          Comments written for you follow this. It is stored only on this computer and sent to the AI tool you chose with each request.
        </p>
      </div>

      {!saved ? (
        work === 'loading' ? (
          <p role="status" className="text-zinc-600">
            Loading…
          </p>
        ) : (
          <button type="button" onClick={() => void load()} className="ui-button-secondary">
            Try again
          </button>
        )
      ) : (
        <>
          <label className="block text-zinc-900">
            Your wishes
            <textarea
              rows={2}
              value={style.instructions}
              maxLength={MAX_INSTRUCTIONS_LENGTH}
              readOnly={work !== null}
              onChange={(event) => change({ instructions: event.target.value })}
              placeholder="Short sentences, lower case, no smileys"
              className="ui-input ui-grow mt-1.5 block min-h-[4rem] w-full select-text"
            />
          </label>

          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
              <h3 className="text-zinc-900">Comments that sound like you</h3>
              <button type="button" disabled={work !== null} onClick={() => void learn()} className="ui-button-secondary inline-flex items-center gap-2 !px-4 !py-1.5">
                {work === 'learning' && <Ring spinning className="h-4 w-4" />}
                {work === 'learning' ? 'Reading your comments…' : 'Learn from my GitHub comments'}
              </button>
            </div>
            {style.examples.length > 0 ? (
              <ul className="divide-y divide-zinc-200">
                {style.examples.map((text, i) => (
                  <Example
                    key={i}
                    text={text}
                    onChange={(next) => change({ examples: style.examples.map((other, j) => (j === i ? next : other)) })}
                    onRemove={() => change({ examples: style.examples.filter((_, j) => j !== i) })}
                  />
                ))}
              </ul>
            ) : (
              <p className="text-zinc-600">None yet. Without them, comments are short and plain.</p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3 border-t border-zinc-300 pt-5">
            <button type="button" disabled={!changed || work !== null} onClick={() => void save()} className="ui-button-primary">
              {work === 'saving' ? 'Saving…' : 'Save'}
            </button>
            {changed && work === null && (
              <button
                type="button"
                onClick={() => {
                  setStyle(saved);
                  setMessage(null);
                }}
                className="ui-text-button"
              >
                Discard changes
              </button>
            )}
            <p role="status" className="text-zinc-700">
              {message}
            </p>
          </div>
        </>
      )}
      {error && (
        <p role="alert" className="select-text break-words text-rose-700">
          {error}
        </p>
      )}
    </section>
  );
};
