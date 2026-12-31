import React, { useState } from 'react';
import type { AiToolId } from '@cabin/shared';
import { MessageSquare, RefreshCw } from 'lucide-react';
import { useCabinStore, type ChatMessage } from '../../store';
import { TOOL_LABELS } from '../../lib/ai';
import { Markdown } from '../Markdown';
import { ToolSelect } from './ToolSelect';

const Message: React.FC<{ role: ChatMessage['role']; author: string; children: string }> = ({ role, author, children }) => (
  <div className={`flex flex-col space-y-1 ${role === 'user' ? 'items-end' : 'items-start'}`}>
    <span className="text-[11px] text-zinc-500 font-semibold px-1">{author}</span>
    <div
      className={`p-2.5 rounded-2xl text-xs max-w-[85%] leading-relaxed ${
        role === 'user' ? 'bg-indigo-600 text-white' : 'bg-white border border-zinc-200 text-zinc-700'
      }`}
    >
      <Markdown>{children}</Markdown>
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
  const [expanded, setExpanded] = useState(false);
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
    <div className="mt-4 border-t border-zinc-200 pt-3 space-y-2">
      <button
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
        className="w-full flex items-center gap-2 bg-indigo-50/50 hover:bg-indigo-50 border border-indigo-100 p-2.5 rounded-xl text-xs text-indigo-700 font-bold transition-colors"
      >
        <MessageSquare className="h-4 w-4" />
        <span>Ask about this pull request</span>
      </button>

      {expanded && (
        <div className="bg-zinc-50 border border-zinc-200 rounded-2xl p-3 flex flex-col space-y-3 select-text">
          <div className="overflow-y-auto space-y-3 max-h-[200px] pr-1">
            {chatMessages.length === 0 && (
              <p className="text-xs text-zinc-500 text-center py-4">
                The tool sees the description, the discussion summary and the findings shown above, not the diff.
              </p>
            )}
            {chatMessages.map((msg, i) => (
              <Message key={i} role={msg.role} author={msg.role === 'user' ? 'You' : TOOL_LABELS[msg.tool ?? tool]}>
                {msg.content}
              </Message>
            ))}
            {chatStreamingResponse && (
              <Message role="assistant" author={`${answering} (writing)`}>{chatStreamingResponse}</Message>
            )}
            {chatLoading && !chatStreamingResponse && (
              <p role="status" className="flex items-center gap-1.5 text-zinc-500 text-[11px] pl-1">
                <RefreshCw className="h-3 w-3 animate-spin" />
                {answering} is working on an answer...
              </p>
            )}
          </div>

          <form onSubmit={send} className="flex flex-wrap gap-2">
            <ToolSelect label="AI tool for this question" value={tool} onChange={setPicked} />
            <input
              type="text"
              aria-label="Question"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              disabled={chatLoading}
              placeholder="Ask a question about this pull request"
              className="flex-1 min-w-[10rem] ui-input px-3 py-2 text-xs"
            />
            <button
              type="submit"
              disabled={chatLoading || !input.trim()}
              className="ui-button-primary px-3 py-2 text-xs font-bold disabled:opacity-40"
            >
              Send
            </button>
          </form>
        </div>
      )}
    </div>
  );
};
