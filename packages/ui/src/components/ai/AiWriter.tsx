import React, { useEffect, useRef, useState } from 'react';
import type { WriteRequest } from '@cabin/shared';
import { saysSomething } from '../../lib/draft';
import { errorMessage } from '../../lib/errors';
import { useCabinStore } from '../../store';
import { Ring } from '../review-jobs/JobIcon';

interface AiWriterInput extends Pick<WriteRequest, 'ref' | 'kind' | 'tool'> {
  text: string;
  onText: (text: string) => void;
}

export interface AiWriterState {
  aiOff: boolean;
  busy: boolean;
  error: string | null;
  /** Null when there is nothing to undo, also after the new text was edited. */
  undo: (() => void) | null;
  /** Resolves to true when the text was replaced. */
  write: (request: Pick<WriteRequest, 'note' | 'current'>) => Promise<boolean>;
}

/** Replaces a text with one from the AI tool. An answer that comes after the field was closed is dropped. */
export const useAiWriter = ({ ref, kind, tool, text, onText }: AiWriterInput): AiWriterState => {
  const aiOff = useCabinStore((state) => state.settings.aiTool === null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [replaced, setReplaced] = useState<{ before: string; after: string } | null>(null);
  const open = useRef(true);

  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);

  return {
    aiOff,
    busy,
    error,
    undo:
      replaced && replaced.after === text && !busy
        ? () => {
            onText(replaced.before);
            setReplaced(null);
          }
        : null,
    write: async (request) => {
      setBusy(true);
      setError(null);
      try {
        const { text: after } = await window.electronAPI.writeText({ ref, kind, ...(tool && { tool }), ...request });
        if (!open.current) return false;
        if (!after.trim()) throw new Error('The tool returned no text.');
        setReplaced({ before: text, after });
        onText(after);
        return true;
      } catch (err) {
        if (open.current) setError(errorMessage(err));
        return false;
      } finally {
        if (open.current) setBusy(false);
      }
    },
  };
};

const Undo: React.FC<{ writer: AiWriterState }> = ({ writer }) =>
  writer.undo && (
    <button type="button" onClick={writer.undo} className="ui-text-button">
      Undo
    </button>
  );

const Feedback: React.FC<{ writer: AiWriterState }> = ({ writer }) => (
  <>
    {writer.busy && (
      <span role="status" className="flex items-center gap-2 text-zinc-600">
        <Ring spinning className="h-4 w-4" />
        Writing…
      </span>
    )}
    {writer.error && (
      <p role="alert" className="min-w-0 basis-full break-words text-rose-700">
        Not written: {writer.error}
      </p>
    )}
  </>
);

const OFF_HINT = 'AI is off. Choose a tool in Settings.';

/** Turns the rough words in the field into a comment. With an empty field it answers the open question. */
export const WriteWithAi: React.FC<{ writer: AiWriterState; text: string; hasQuestion: boolean }> = ({ writer, text, hasQuestion }) => {
  const note = saysSomething(text) ? text.trim() : '';
  const hint = writer.aiOff ? OFF_HINT : !note && !hasQuestion ? 'Type a few words first.' : null;
  return (
    <div className="flex min-h-8 min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
      {!writer.busy && (
        <button
          type="button"
          disabled={hint !== null}
          title={hint ?? (note ? 'Turns your words into a comment' : 'Answers the open question')}
          onClick={() => void writer.write({ note })}
          className="ui-text-button"
        >
          Write with AI
        </button>
      )}
      {writer.aiOff && <span className="text-xs text-zinc-600">{OFF_HINT}</span>}
      <Undo writer={writer} />
      <Feedback writer={writer} />
    </div>
  );
};

/** Asks how a finished text should change. */
export const RewriteWithAi: React.FC<{ writer: AiWriterState; text: string }> = ({ writer, text }) => {
  const [open, setOpen] = useState(false);
  const [wish, setWish] = useState('');
  const opener = useRef<HTMLButtonElement>(null);

  const close = () => {
    setOpen(false);
    requestAnimationFrame(() => opener.current?.focus());
  };

  const rewrite = async () => {
    if (!wish.trim() || !text.trim() || writer.busy) return;
    if (!(await writer.write({ note: wish.trim(), current: text }))) return;
    setWish('');
    close();
  };

  return (
    <div className="flex min-h-10 flex-wrap items-center gap-x-3 gap-y-1">
      {open && !writer.aiOff ? (
        <>
          <input
            autoFocus
            type="text"
            aria-label="How should the text change?"
            value={wish}
            maxLength={5_000}
            readOnly={writer.busy}
            onChange={(event) => setWish(event.target.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return;
              // Neither key may reach the dialog, where it would submit or close.
              event.preventDefault();
              event.stopPropagation();
              if (event.key === 'Enter') void rewrite();
              else if (!writer.busy) close();
            }}
            placeholder="Shorter, or: ask for a screenshot too"
            className="ui-input min-w-[14rem] flex-1 !rounded-full !py-2"
          />
          <button
            type="button"
            disabled={writer.busy || !wish.trim() || !text.trim()}
            onClick={() => void rewrite()}
            className="ui-button-secondary !px-4 !py-2"
          >
            Rewrite
          </button>
        </>
      ) : (
        <button
          ref={opener}
          type="button"
          disabled={writer.aiOff || !text.trim()}
          title={writer.aiOff ? OFF_HINT : undefined}
          onClick={() => setOpen(true)}
          className="ui-text-button"
        >
          Rewrite
        </button>
      )}
      {writer.aiOff && <span className="text-xs text-zinc-600">{OFF_HINT}</span>}
      <Undo writer={writer} />
      <Feedback writer={writer} />
    </div>
  );
};
