import React, { useEffect, useRef } from 'react';
import type { IssueItem } from '@cabin/shared';
import { useIssuesStore } from '../../issues-store';
import { itemKey } from '../../lib/inbox';
import { WritePreview } from './WritePreview';

export const ReplyBox: React.FC<{ item: IssueItem; onLeave: () => void }> = ({ item, onLeave }) => {
  const key = itemKey(item);
  const body = useIssuesStore((state) => state.replies[key] ?? '');
  const pending = useIssuesStore((state) => state.pending[key]);
  const requested = useIssuesStore((state) => state.replyTo === key);
  const { setReply, sendReply, requestReply } = useIssuesStore.getState();
  const field = useRef<HTMLTextAreaElement>(null);
  const sending = pending === 'comment';

  useEffect(() => {
    if (!requested) return;
    requestReply(null);
    const element = field.current;
    element?.focus();
    element?.setSelectionRange(element.value.length, element.value.length);
  }, [requested]);

  const send = () => {
    if (body.trim() && !pending) void sendReply(item);
  };

  return (
    <form
      className="shrink-0 space-y-2 border-t border-line px-5 pb-4 pt-3"
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
    >
      <WritePreview
        label="Reply"
        value={body}
        rows={body ? 4 : 2}
        disabled={sending}
        textareaRef={field}
        placeholder="Write a comment"
        onChange={(value) => setReply(key, value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            send();
          } else if (event.key === 'Escape') {
            event.stopPropagation();
            onLeave();
          }
        }}
      />
      {body.trim() && (
        <div className="flex items-center justify-end gap-3">
          <span className="text-xs text-zinc-600">Draft kept on this computer</span>
          <button type="submit" disabled={Boolean(pending)} title="⌘ Enter" className="ui-button-primary !px-4 !py-1.5">
            {sending ? 'Sending…' : 'Comment'}
          </button>
        </div>
      )}
    </form>
  );
};
