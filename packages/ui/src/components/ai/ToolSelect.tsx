import React from 'react';
import type { AiToolId } from '@cabin/shared';
import { useAiStore } from '../../ai-store';
import { TOOL_IDS, TOOL_LABELS } from '../../lib/ai';

interface ToolSelectProps {
  label: string;
  value: AiToolId;
  onChange: (tool: AiToolId) => void;
}

export const ToolSelect: React.FC<ToolSelectProps> = ({ label, value, onChange }) => {
  const tools = useAiStore((state) => state.tools);
  return (
    <select
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value as AiToolId)}
      className="ui-input px-3 py-2 text-xs"
    >
      {TOOL_IDS.map((id) => {
        const missing = tools.some((tool) => tool.id === id && !tool.available);
        return (
          <option key={id} value={id} disabled={missing}>
            {TOOL_LABELS[id]}{missing ? ' (not available)' : ''}
          </option>
        );
      })}
    </select>
  );
};
