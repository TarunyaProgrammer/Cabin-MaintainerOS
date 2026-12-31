import React, { useEffect } from 'react';
import type { AiToolId } from '@cabin/shared';
import { useAiToolsStore } from '../../ai-tools-store';
import { TOOL_IDS, TOOL_LABELS } from '../../lib/ai';

interface ToolSelectProps {
  label: string;
  value: AiToolId;
  onChange: (tool: AiToolId) => void;
}

export const ToolSelect: React.FC<ToolSelectProps> = ({ label, value, onChange }) => {
  const { tools, detectTools } = useAiToolsStore();

  useEffect(() => {
    if (tools.length === 0) void detectTools();
  }, []);

  return (
    <select
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value as AiToolId)}
      className="ui-input !rounded-full !py-2"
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
