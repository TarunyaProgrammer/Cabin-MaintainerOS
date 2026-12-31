import React, { useEffect } from 'react';
import type { AiToolId, AiToolPaths } from '@cabin/shared';
import { useAiStore } from '../../ai-store';
import { TOOL_ACCESS, TOOL_IDS, TOOL_LABELS } from '../../lib/ai';

interface AiSettingsProps {
  tool: AiToolId | null;
  onToolChange: (tool: AiToolId | null) => void;
  paths: AiToolPaths;
  onPathsChange: (paths: AiToolPaths) => void;
}

export const AiSettings: React.FC<AiSettingsProps> = ({ tool, onToolChange, paths, onPathsChange }) => {
  const { tools, detecting, detectError, detectTools } = useAiStore();

  useEffect(() => {
    detectTools();
  }, []);

  return (
    <fieldset className="space-y-3">
      <legend className="text-xs font-bold text-zinc-400 uppercase tracking-wider pl-1">AI review</legend>
      <p className="text-[11px] text-zinc-500 pl-1">
        Choose the default tool. You can pick another one for each review. Cabin uses the login of the tool itself and never
        gives it your GitHub token.
      </p>

      <label className="flex items-center gap-2 text-xs font-semibold text-zinc-700 pl-1">
        <input type="radio" name="ai-tool" checked={tool === null} onChange={() => onToolChange(null)} />
        Off
      </label>

      {TOOL_IDS.map((id) => {
        const status = tools.find((candidate) => candidate.id === id);
        const selectable = status?.available || tool === id || Boolean(paths[id]?.trim());
        return (
          <div key={id} className="border border-zinc-200 rounded-xl p-4 space-y-2">
            <label className="flex flex-wrap items-center gap-2 text-xs font-semibold text-zinc-700">
              <input
                type="radio"
                name="ai-tool"
                checked={tool === id}
                disabled={!selectable}
                onChange={() => onToolChange(id)}
              />
              {TOOL_LABELS[id]}
              <span className={`font-normal ${status?.available ? 'text-emerald-700' : 'text-zinc-500'}`}>
                {status?.available ? `Version ${status.version} found` : detecting ? 'Checking...' : status ? 'Not available' : ''}
              </span>
            </label>
            {status?.problem && <p className="text-[11px] text-amber-700 break-words select-text">{status.problem}</p>}
            <p className="text-[11px] text-zinc-500 leading-relaxed">{TOOL_ACCESS[id]}</p>
            <input
              type="text"
              aria-label={`Custom path for ${TOOL_LABELS[id]} (optional)`}
              value={paths[id] ?? ''}
              onChange={(e) => onPathsChange({ ...paths, [id]: e.target.value })}
              placeholder={status?.path ?? 'Custom path (optional)'}
              spellCheck={false}
              className="ui-input w-full px-3 py-2 text-xs font-mono"
            />
          </div>
        );
      })}

      <div className="flex items-center gap-3 pl-1">
        <button type="button" disabled={detecting} onClick={detectTools} className="ui-button-secondary px-3 py-1.5 disabled:opacity-50">
          Check again
        </button>
        <span className="text-[11px] text-zinc-500">A custom path is checked after you save.</span>
      </div>
      {detectError && <p role="alert" className="text-[11px] text-rose-700">{detectError}</p>}
    </fieldset>
  );
};
