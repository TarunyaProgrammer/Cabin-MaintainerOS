import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Eye, EyeOff, ShieldCheck, AlertCircle } from 'lucide-react';
import { useCabinStore } from '../store';
import { errorMessage } from '../lib/errors';
import { buildSettingsUpdate } from '../lib/settings';
import { useAiToolsStore } from '../ai-tools-store';
import { AiSettings } from './ai/AiSettings';
import { WritingStyleSettings } from './ai/WritingStyleSettings';
import { NotificationSettings } from './NotificationSettings';

const labelClass = 'block text-zinc-900';

const TOPICS = { github: 'GitHub', ai: 'AI review', notifications: 'Notifications' } as const;
type Topic = keyof typeof TOPICS;

export const Settings: React.FC = () => {
  const { settings, loadSettings, saveSettings } = useCabinStore();
  const [topic, setTopic] = useState<Topic>('github');
  const [githubToken, setGithubToken] = useState('');
  const [workspacePath, setWorkspacePath] = useState('');
  const [aiTool, setAiTool] = useState(settings.aiTool);
  const [aiToolPaths, setAiToolPaths] = useState(settings.aiToolPaths);
  const [showToken, setShowToken] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const [confirmingRemove, setConfirmingRemove] = useState(false);
  const [saving, setSaving] = useState(false);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const successTimer = useRef<ReturnType<typeof setTimeout>>();

  const { hasGithubToken, secureStorageAvailable } = settings;
  const showTokenInput = !hasGithubToken || replacing;

  const resetForm = () => {
    const current = useCabinStore.getState().settings;
    setWorkspacePath(current.workspacePath);
    setAiTool(current.aiTool);
    setAiToolPaths(current.aiToolPaths);
  };

  useEffect(() => {
    loadSettings().then(resetForm);
    return () => clearTimeout(successTimer.current);
  }, []);

  const closeTokenInput = () => {
    setGithubToken('');
    setShowToken(false);
    setReplacing(false);
    setConfirmingRemove(false);
  };

  const save = async (update: Parameters<typeof saveSettings>[0], message: string): Promise<boolean> => {
    clearTimeout(successTimer.current);
    setSuccessMessage(null);
    setSaveError(null);
    setSaving(true);
    try {
      await saveSettings(update);
      closeTokenInput();
      setSuccessMessage(message);
      successTimer.current = setTimeout(() => setSuccessMessage(null), 2000);
      return true;
    } catch (err) {
      setSaveError(errorMessage(err));
      return false;
    } finally {
      setSaving(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!workspacePath.trim()) {
      setSuccessMessage(null);
      setSaveError('The workspace directory cannot be empty.');
      return;
    }
    const update = buildSettingsUpdate(settings, { githubToken, workspacePath, aiTool, aiToolPaths });
    if (await save(update, 'Settings saved.')) {
      resetForm();
      if (update.aiToolPaths) useAiToolsStore.getState().detectTools();
    }
  };

  return (
    <div className="max-w-2xl space-y-5">
      <div role="group" aria-label="Settings topic" className="ui-segmented">
        {(Object.keys(TOPICS) as Topic[]).map((name) => (
          <button key={name} type="button" aria-pressed={name === topic} onClick={() => setTopic(name)}>
            {TOPICS[name]}
          </button>
        ))}
      </div>
      {topic === 'notifications' ? (
        <NotificationSettings />
      ) : (
      <form onSubmit={handleSave} className="ui-panel space-y-7 p-7">
        {topic === 'github' ? (
        <>
        {/* GitHub PAT */}
        <div className="space-y-2">
          {showTokenInput ? (
            <label htmlFor="github-token" className={labelClass}>GitHub personal access token</label>
          ) : (
            <span className={labelClass}>GitHub personal access token</span>
          )}

          {hasGithubToken && (
            <div className="flex items-center justify-between gap-3 ui-capsule px-4 py-2">
              <span className="flex items-center gap-2 text-zinc-800">
                <ShieldCheck className="h-4 w-4 shrink-0" strokeWidth={1.4} aria-hidden />
                Token saved in your system keychain
              </span>
              <div className="flex items-center gap-3 shrink-0">
                {replacing || confirmingRemove ? (
                  <button type="button" onClick={closeTokenInput} className="ui-focus rounded text-zinc-700 underline-offset-4 hover:underline">
                    Cancel
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={!secureStorageAvailable}
                    onClick={() => setReplacing(true)}
                    className="ui-focus rounded text-zinc-900 underline-offset-4 hover:underline disabled:text-zinc-500"
                  >
                    Replace
                  </button>
                )}
                {!replacing && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => (confirmingRemove ? save({ githubToken: '' }, 'Token removed.') : setConfirmingRemove(true))}
                    className="ui-focus rounded text-rose-700 underline-offset-4 hover:underline"
                  >
                    {confirmingRemove ? 'Confirm removal' : 'Remove'}
                  </button>
                )}
              </div>
            </div>
          )}

          {showTokenInput && (
            <div className="relative">
              <input
                id="github-token"
                type={showToken ? 'text' : 'password'}
                value={githubToken}
                onChange={(e) => setGithubToken(e.target.value)}
                disabled={!secureStorageAvailable}
                autoComplete="off"
                spellCheck={false}
                aria-describedby="github-token-help"
                placeholder="ghp_..."
                className="ui-input w-full pr-12 disabled:opacity-60"
              />
              <button
                type="button"
                aria-label={showToken ? 'Hide token' : 'Show token'}
                onClick={() => setShowToken(!showToken)}
                className="ui-icon-button absolute right-2 top-1/2 -translate-y-1/2"
              >
                {showToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          )}

          {!secureStorageAvailable && (
            <p className="text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
              A token can't be saved because your system keychain is unavailable. Cabin never stores tokens unencrypted.
              Unlock or enable the keychain, then restart Cabin.
            </p>
          )}

          <p id="github-token-help" className="text-xs text-zinc-600">
            Use a classic token with the <code>repo</code> scope. Add <code>workflow</code> only to merge changes to
            workflow files.
          </p>
          <p className="text-xs text-zinc-600">
            <Link to="/automation?tab=repositories" className="ui-focus underline">
              Choose what Cabin does on its own in each repository
            </Link>
          </p>
        </div>

        {/* Workspace Path */}
        <div className="space-y-2">
          <label htmlFor="workspace-path" className={labelClass}>Workspace folder</label>
          <input
            id="workspace-path"
            type="text"
            value={workspacePath}
            onChange={(e) => setWorkspacePath(e.target.value)}
            aria-describedby="workspace-path-help"
            placeholder="/Users/username/Cabin"
            className="ui-input w-full"
          />
          <p id="workspace-path-help" className="text-xs text-zinc-600">
            Where Cabin keeps local copies of repositories.
          </p>
        </div>

        </>
        ) : (
        <AiSettings tool={aiTool} onToolChange={setAiTool} paths={aiToolPaths} onPathsChange={setAiToolPaths} />
        )}

        {/* Save and feedback button */}
        <div className="flex items-center gap-3 border-t border-zinc-300 pt-5 select-none">
          <button
            type="submit"
            disabled={saving}
            className="ui-button-primary shrink-0"
          >
            Save settings
          </button>

          {successMessage && (
            <div role="status" className="flex items-center gap-1.5 text-zinc-900">
              <ShieldCheck className="h-4 w-4" />
              <span>{successMessage}</span>
            </div>
          )}
          {saveError && (
            <div role="alert" className="flex items-center gap-1.5 text-rose-700 select-text">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>Not saved: {saveError}</span>
            </div>
          )}
        </div>
      </form>
      )}
      {/* Stays mounted, so unsaved changes survive a look at another topic. */}
      <div hidden={topic !== 'ai'}>
        <WritingStyleSettings />
      </div>
    </div>
  );
};
