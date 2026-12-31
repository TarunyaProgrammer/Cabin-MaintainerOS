import React, { useEffect, useRef, useState } from 'react';
import { Settings as SettingsIcon, Save, Eye, EyeOff, ShieldCheck, AlertCircle } from 'lucide-react';
import { useCabinStore } from '../store';
import { errorMessage } from '../lib/errors';
import { buildSettingsUpdate } from '../lib/settings';

const labelClass = 'text-xs font-bold text-zinc-400 uppercase tracking-wider pl-1';

export const Settings: React.FC = () => {
  const { settings, loadSettings, saveSettings } = useCabinStore();
  const [githubToken, setGithubToken] = useState('');
  const [workspacePath, setWorkspacePath] = useState('');
  const [antigravityPath, setAntigravityPath] = useState('');
  const [showToken, setShowToken] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const [confirmingRemove, setConfirmingRemove] = useState(false);
  const [saving, setSaving] = useState(false);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const successTimer = useRef<ReturnType<typeof setTimeout>>();

  const { hasGithubToken, secureStorageAvailable } = settings;
  const showTokenInput = !hasGithubToken || replacing;

  const resetPaths = () => {
    const current = useCabinStore.getState().settings;
    setWorkspacePath(current.workspacePath);
    setAntigravityPath(current.antigravityPath);
  };

  useEffect(() => {
    loadSettings().then(resetPaths);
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
    const update = buildSettingsUpdate(settings, { githubToken, workspacePath, antigravityPath });
    if (await save(update, 'Settings saved successfully!')) resetPaths();
  };

  return (
    <div className="max-w-2xl mx-auto space-y-6">
      {/* Header */}
      <div className="space-y-1">
        <h1 className="text-xl font-semibold tracking-tight text-zinc-900 flex items-center gap-2">
          <SettingsIcon className="h-5 w-5 text-zinc-500" />
          Settings
        </h1>
        <p className="text-xs text-zinc-500">Configure local credentials, workspace directories, and AI executables.</p>
      </div>

      <form onSubmit={handleSave} className="ui-card p-8 space-y-6">
        {/* GitHub PAT */}
        <div className="space-y-2">
          {showTokenInput ? (
            <label htmlFor="github-token" className={labelClass}>GitHub Personal Access Token (PAT)</label>
          ) : (
            <span className={labelClass}>GitHub Personal Access Token (PAT)</span>
          )}

          {hasGithubToken && (
            <div className="flex items-center justify-between gap-3 bg-zinc-50 border border-zinc-200 rounded-xl px-4 py-2.5">
              <span className="flex items-center gap-2 text-xs text-zinc-700">
                <ShieldCheck className="h-4 w-4 text-emerald-600 shrink-0" />
                Token saved in your system keychain
              </span>
              <div className="flex items-center gap-3 text-xs font-bold shrink-0">
                {replacing || confirmingRemove ? (
                  <button type="button" onClick={closeTokenInput} className="text-zinc-500 hover:text-zinc-800 transition-colors">
                    Cancel
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={!secureStorageAvailable}
                    onClick={() => setReplacing(true)}
                    className="text-brandGreen hover:text-brandGreenHover transition-colors disabled:opacity-40"
                  >
                    Replace
                  </button>
                )}
                {!replacing && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => (confirmingRemove ? save({ githubToken: '' }, 'Token removed.') : setConfirmingRemove(true))}
                    className="text-rose-600 hover:text-rose-700 transition-colors disabled:opacity-40"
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
                className="ui-input w-full px-4 py-3 pr-12 text-xs font-mono text-zinc-800 focus:outline-none placeholder:text-zinc-300 disabled:opacity-50"
              />
              <button
                type="button"
                aria-label={showToken ? 'Hide token' : 'Show token'}
                onClick={() => setShowToken(!showToken)}
                className="absolute right-4 top-3 text-zinc-450 hover:text-zinc-700 transition-colors"
              >
                {showToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          )}

          {!secureStorageAvailable && (
            <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
              A token can't be saved because your system keychain is unavailable. Cabin never stores tokens unencrypted.
              Unlock or enable the keychain, then restart Cabin.
            </p>
          )}

          <p id="github-token-help" className="text-[10px] text-zinc-500 pl-1">
            A classic token needs the <code>repo</code> scope. Add <code>workflow</code> only if you want to merge pull
            requests that change workflow files.
          </p>
        </div>

        {/* Workspace Path */}
        <div className="space-y-2">
          <label htmlFor="workspace-path" className={labelClass}>Cabin Workspace Directory</label>
          <input
            id="workspace-path"
            type="text"
            value={workspacePath}
            onChange={(e) => setWorkspacePath(e.target.value)}
            aria-describedby="workspace-path-help"
            placeholder="/Users/username/Cabin"
            className="ui-input w-full px-4 py-3 text-xs font-mono text-zinc-800 focus:outline-none"
          />
          <p id="workspace-path-help" className="text-[10px] text-zinc-500 pl-1">
            Local folder where git worktrees and cache files will be stored. Defaults to <code>~/Cabin</code>.
          </p>
        </div>

        {/* Antigravity executable path */}
        <div className="space-y-2">
          <label htmlFor="antigravity-path" className={labelClass}>Antigravity Executable Path (Optional)</label>
          <input
            id="antigravity-path"
            type="text"
            value={antigravityPath}
            onChange={(e) => setAntigravityPath(e.target.value)}
            aria-describedby="antigravity-path-help"
            placeholder="/usr/local/bin/antigravity"
            className="ui-input w-full px-4 py-3 text-xs font-mono text-zinc-800 focus:outline-none"
          />
          <p id="antigravity-path-help" className="text-[10px] text-zinc-500 pl-1">
            Path of the Antigravity CLI. Only needed for AI reviews; leave it empty to review without AI.
          </p>
        </div>

        {/* Save and feedback button */}
        <div className="flex items-center gap-3 border-t border-zinc-200 pt-4 mt-6 select-none">
          <button
            type="submit"
            disabled={saving}
            className="ui-button-primary flex items-center gap-2 px-5 py-2.5 text-xs font-bold shrink-0 disabled:opacity-50"
          >
            <Save className="h-3.5 w-3.5" />
            <span>Save Settings</span>
          </button>

          {successMessage && (
            <div role="status" className="flex items-center gap-1.5 text-xs text-emerald-700">
              <ShieldCheck className="h-4 w-4" />
              <span>{successMessage}</span>
            </div>
          )}
          {saveError && (
            <div role="alert" className="flex items-center gap-1.5 text-xs text-rose-700 select-text">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>Not saved: {saveError}</span>
            </div>
          )}
        </div>
      </form>
    </div>
  );
};
