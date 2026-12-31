import React, { useEffect } from 'react';
import type { AiToolId, AiToolPaths } from '@cabin/shared';
import { useAiToolsStore } from '../../ai-tools-store';
import { TOOL_ACCESS, TOOL_IDS, TOOL_LABELS } from '../../lib/ai';

interface AiSettingsProps {
  tool: AiToolId | null;
  onToolChange: (tool: AiToolId | null) => void;
  paths: AiToolPaths;
  onPathsChange: (paths: AiToolPaths) => void;
}

export const AiSettings: React.FC<AiSettingsProps> = ({ tool, onToolChange, paths, onPathsChange }) => {
  const { tools, detecting, detectError, detectTools } = useAiToolsStore();

  useEffect(() => {
    detectTools();
  }, []);

  return (
    <fieldset className="space-y-3">
      <legend className="sr-only">AI review</legend>
      <p className="text-zinc-700">Your default tool. You can pick another one for each review.</p>

      <label className="flex min-h-[40px] items-center gap-3 text-zinc-900">
        <input type="radio" name="ai-tool" checked={tool === null} onChange={() => onToolChange(null)} />
        Off
      </label>

      {TOOL_IDS.map((id) => {
        const status = tools.find((candidate) => candidate.id === id);
        const selectable = status?.available || tool === id || Boolean(paths[id]?.trim());
        return (
          <div key={id} className="space-y-1.5">
            <label className="flex min-h-[40px] flex-wrap items-center gap-3 text-zinc-900">
              <input
                type="radio"
                name="ai-tool"
                checked={tool === id}
                disabled={!selectable}
                onChange={() => onToolChange(id)}
              />
              {TOOL_LABELS[id]}
              <span className="ml-auto text-xs text-zinc-600">
                {status?.available ? `Version ${status.version}` : detecting ? 'Checking...' : status ? 'Not available' : ''}
              </span>
            </label>
            {status?.problem && <p className="pl-7 text-xs text-amber-700 break-words select-text">{status.problem}</p>}
            {tool === id && <p className="pl-7 text-xs leading-relaxed text-zinc-600">{TOOL_ACCESS[id]}</p>}
          </div>
        );
      })}

      <details className="border-t border-zinc-300 pt-4">
        <summary className="ui-focus w-fit cursor-pointer rounded text-zinc-700">Custom paths</summary>
        <div className="mt-3 space-y-3">
          {TOOL_IDS.map((id) => (
            <label key={id} className="block space-y-1 text-xs text-zinc-700">
              {TOOL_LABELS[id]}
              <input
                type="text"
                value={paths[id] ?? ''}
                onChange={(e) => onPathsChange({ ...paths, [id]: e.target.value })}
                placeholder={tools.find((candidate) => candidate.id === id)?.path ?? 'Not found'}
                spellCheck={false}
                className="ui-input w-full !py-2 font-mono text-xs"
              />
            </label>
          ))}
          <button type="button" disabled={detecting} onClick={detectTools} className="ui-text-button">
            {detecting ? 'Checking…' : 'Check again'}
          </button>
        </div>
      </details>
      {detectError && <p role="alert" className="text-xs text-rose-700">{detectError}</p>}
    </fieldset>
  );
};
