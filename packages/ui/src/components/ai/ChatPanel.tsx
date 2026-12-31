import React, { useState } from 'react';
import type { AiToolId } from '@cabin/shared';
import { useCabinStore, type ChatMessage } from '../../store';
import { TOOL_LABELS } from '../../lib/ai';
import { Markdown } from '../Markdown';
import { Ring } from '../review-jobs/JobIcon';
import { ToolSelect } from './ToolSelect';

const Message: React.FC<{ role: ChatMessage['role']; author: string; children: string }> = ({ role, author, children }) => (
  <div className={`flex flex-col gap-1 ${role === 'user' ? 'items-end' : 'items-start'}`}>
    <span className="px-1 text-xs text-zinc-600">{author}</span>
    <div
      className={`max-w-[85%] rounded-2xl px-4 py-2.5 ${
        role === 'user' ? 'select-text whitespace-pre-wrap break-words bg-ink text-onInk' : 'bg-zinc-900/[0.05] text-zinc-800'
      }`}
    >
      {role === 'user' ? children : <Markdown>{children}</Markdown>}
    </div>
  </div>
);

interface ChatPanelProps {
  defaultTool: AiToolId;
  buildContext: () => string;
}

export const ChatPanel: React.FC<ChatPanelProps> = ({ defaultTool, buildContext }) => {
  const { activeReview, sendChatMessage } = useCabinStore();
  const { chatMessages, chatLoading, chatStreamingResponse, chatTool } = activeReview;
  const [input, setInput] = useState('');
  const [picked, setPicked] = useState<AiToolId | null>(null);
  const tool = picked ?? defaultTool;
  const answering = TOOL_LABELS[chatTool ?? tool];

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    const question = input.trim();
    if (!question || chatLoading) return;
    setInput('');
    await sendChatMessage(question, buildContext(), tool);
  };

  return (
    <details className="border-t border-zinc-200 pt-4">
      <summary className="ui-focus w-fit cursor-pointer rounded text-zinc-900">Ask about this pull request</summary>
      <div className="mt-3 space-y-4">
        {chatMessages.length === 0 && (
          <p className="text-zinc-600">
            The tool sees the description, the discussion summary and the findings shown above, not the diff.
          </p>
        )}
        {chatMessages.map((msg, i) => (
          <Message key={i} role={msg.role} author={msg.role === 'user' ? 'You' : TOOL_LABELS[msg.tool ?? tool]}>
            {msg.content}
          </Message>
        ))}
        {chatStreamingResponse && (
          <Message role="assistant" author={`${answering} (writing)`}>
            {chatStreamingResponse}
          </Message>
        )}
        {chatLoading && !chatStreamingResponse && (
          <p role="status" className="flex items-center gap-2 text-zinc-600">
            <Ring spinning className="h-4 w-4" />
            {answering} is working on an answer…
          </p>
        )}
        <form onSubmit={send} className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            aria-label="Question"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            disabled={chatLoading}
            placeholder="What does this change for users?"
            className="ui-input min-w-[12rem] flex-1 !rounded-full !py-2"
          />
          <ToolSelect label="AI tool for this question" value={tool} onChange={setPicked} />
          <button type="submit" disabled={chatLoading || !input.trim()} className="ui-button-secondary !py-2">
            Send
          </button>
        </form>
      </div>
    </details>
  );
};
