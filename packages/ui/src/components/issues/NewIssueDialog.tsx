import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Loader2, PenLine } from 'lucide-react';
import type { AiToolId, ItemRef } from '@cabin/shared';
import { useAiToolsStore } from '../../ai-tools-store';
import { useRepositories } from '../../hooks';
import { useIssuesStore } from '../../issues-store';
import { TOOL_LABELS } from '../../lib/ai';
import { openOnGitHub } from '../../lib/github';
import { isStarred, repoId, sameId } from '../../lib/repos';
import { rememberedRepository, useNewIssueStore } from '../../new-issue-store';
import { useCabinStore } from '../../store';
import { ToolSelect } from '../ai/ToolSelect';
import { Dialog } from '../inbox/Dialog';
import { WritePreview } from './WritePreview';

const LINK = 'ui-focus rounded text-zinc-900 underline underline-offset-4';

const AiDraft: React.FC = () => {
  const { note, drafting, draftError, form, setNote, writeDraft } = useNewIssueStore();
  const defaultTool = useCabinStore((state) => state.settings.aiTool);
  const tools = useAiToolsStore((state) => state.tools);
  const [picked, setPicked] = useState<AiToolId | null>(null);
  const tool = picked ?? defaultTool;

  useEffect(() => {
    if (defaultTool && tools.length === 0) void useAiToolsStore.getState().detectTools();
  }, [defaultTool]);

  if (!tool) {
    return (
      <p className="rounded-2xl bg-zinc-100 px-4 py-3 text-zinc-700">
        AI is off.{' '}
        <Link to="/settings" className={LINK}>
          Choose a tool in Settings
        </Link>{' '}
        to turn notes into a draft. What you typed here is kept.
      </p>
    );
  }

  return (
    <div className="space-y-3 rounded-2xl bg-zinc-100 p-4">
      <label className="block text-xs text-zinc-700">
        Describe it in your own words
        <textarea
          autoFocus
          rows={3}
          value={note}
          maxLength={10_000}
          readOnly={drafting}
          onChange={(event) => setNote(event.target.value)}
          placeholder="The timer keeps running when the laptop sleeps. Should pause and continue on wake."
          className="ui-input mt-1.5 block w-full resize-y"
        />
      </label>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <ToolSelect label="AI tool" value={tool} onChange={setPicked} />
        <button
          type="button"
          disabled={drafting || !note.trim() || !form.repository}
          onClick={() => void writeDraft(tool)}
          className="ui-button-primary inline-flex items-center gap-2 !px-4 !py-1.5"
        >
          {drafting && <Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" aria-hidden />}
          {drafting ? `${TOOL_LABELS[tool]} is writing…` : 'Write a draft'}
        </button>
      </div>
      {draftError && (
        <p role="alert" className="break-words text-rose-700">
          {draftError}
        </p>
      )}
    </div>
  );
};

const LabelChoice: React.FC<{ names: string[] }> = ({ names }) => {
  const labels = useNewIssueStore((state) => state.form.labels);
  const change = useNewIssueStore((state) => state.change);
  const [query, setQuery] = useState('');
  const chosen = (name: string) => labels.some((label) => sameId(label, name));
  const shown = names.filter((name) => name.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <fieldset className="min-w-0">
      <legend className="mb-1.5 text-xs text-zinc-700">
        Labels{labels.length > 0 && `, ${labels.length} chosen`}
      </legend>
      {names.length > 12 && (
        <input
          type="text"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => event.key === 'Enter' && event.preventDefault()}
          aria-label="Find a label"
          placeholder="Find a label"
          className="ui-input mb-2 w-full !py-1.5"
        />
      )}
      <div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto p-0.5">
        {shown.map((name) => (
          <button
            key={name}
            type="button"
            aria-pressed={chosen(name)}
            onClick={() => change({ labels: chosen(name) ? labels.filter((label) => !sameId(label, name)) : [...labels, name] })}
            className="ui-focus rounded-full border border-zinc-300 px-3 py-1 text-xs text-zinc-800 transition-colors hover:border-zinc-600 aria-pressed:border-ink aria-pressed:bg-ink aria-pressed:text-onInk"
          >
            {name}
          </button>
        ))}
        {shown.length === 0 && <span className="text-zinc-600">{names.length === 0 ? 'This repository has no labels.' : 'Nothing matches.'}</span>}
      </div>
    </fieldset>
  );
};

/** Nothing reaches GitHub before Create is pressed. The text stays when the dialog is closed. */
export const NewIssueDialog: React.FC<{ onCreated: (ref: ItemRef | null) => void }> = ({ onCreated }) => {
  const store = useNewIssueStore();
  const { form, creating, createError, similar, replaced, note } = store;
  const filtered = useIssuesStore((state) => state.filters.repository);
  const { visible, prefs } = useRepositories();
  const names = useMemo(() => visible.map(repoId), [visible]);
  const title = useRef<HTMLInputElement>(null);
  const [withAi, setWithAi] = useState(Boolean(note));
  const options = useIssuesStore((state) => state.options[form.repository.toLowerCase()]);
  const knownLabels = options?.data?.labels.map((label) => label.name) ?? [];
  const extraLabels = form.labels.filter((label) => !knownLabels.some((name) => sameId(name, label)));

  useEffect(() => {
    if (form.repository) return;
    const wanted = [filtered, rememberedRepository()].find((name) => name && names.some((other) => sameId(other, name)));
    // Starred ones come first in the list. Without any, the one with the most open issues is the best guess.
    const busiest = [...visible].sort((a, b) => b.openIssues - a.openIssues)[0];
    const repository = wanted || (names[0] && (isStarred(prefs, names[0]) ? names[0] : repoId(busiest)));
    if (repository) store.change({ repository, title: form.title, body: form.body });
  }, [names]);

  useEffect(() => {
    if (!withAi) title.current?.focus();
  }, []);

  useEffect(() => {
    if (!form.repository) return;
    const [owner, repo] = form.repository.split('/');
    void useIssuesStore.getState().loadOptions({ owner, repo });
  }, [form.repository]);

  // A suggested label that the repository does not have would make GitHub create or refuse it.
  useEffect(() => {
    if (options?.data && extraLabels.length > 0) {
      store.change({ labels: form.labels.filter((label) => !extraLabels.includes(label)) });
    }
  }, [options?.data, form.labels]);

  const submit = async () => {
    if (creating || !form.title.trim() || !form.repository) return;
    const ref = await store.create();
    if (!useNewIssueStore.getState().open) onCreated(ref);
  };

  return (
    <Dialog
      title="New issue"
      onClose={store.hide}
      footer={
        <>
          {!withAi && (
            <button
              type="button"
              onClick={() => setWithAi(true)}
              className="ui-focus mr-auto inline-flex items-center gap-2 rounded-full px-2 py-1.5 text-zinc-800 underline-offset-4 hover:underline"
            >
              <PenLine className="h-4 w-4" strokeWidth={1.4} aria-hidden />
              Write it with AI
            </button>
          )}
          <button type="button" onClick={store.hide} className="ui-button-secondary">
            Cancel
          </button>
          <button type="button" onClick={() => void submit()} disabled={creating || !form.title.trim() || !form.repository} className="ui-button-primary">
            {creating ? 'Creating…' : 'Create issue'}
          </button>
        </>
      }
    >
      <label className="block text-xs text-zinc-700">
        Repository
        <select value={form.repository} disabled={creating} onChange={(event) => store.change({ repository: event.target.value })} className="ui-input mt-1.5 block w-full">
          {names.length === 0 && <option value="">No repositories loaded</option>}
          {names.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
      </label>

      {withAi && <AiDraft />}
      {replaced && (
        <p role="status" className="text-zinc-700">
          The draft replaced your text.{' '}
          <button type="button" onClick={store.undoDraft} className={LINK}>
            Bring it back
          </button>
        </p>
      )}
      {similar.length > 0 && (
        <section aria-label="Similar issues" className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-amber-900">
          <h3 className="mb-1">Maybe this exists already</h3>
          <ul className="space-y-1">
            {similar.map(({ number, title }) => (
              <li key={number}>
                <button
                  type="button"
                  onClick={() => openOnGitHub(form.repository, `/issues/${number}`)}
                  className="ui-focus rounded text-left underline-offset-4 hover:underline"
                >
                  #{number} <bdi>{title}</bdi>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <label className="block text-xs text-zinc-700">
        Title
        <input
          ref={title}
          type="text"
          value={form.title}
          maxLength={256}
          readOnly={creating}
          onChange={(event) => store.change({ title: event.target.value })}
          className="ui-input mt-1.5 block w-full"
        />
      </label>
      <WritePreview label="Text" rows={6} value={form.body} disabled={creating} onChange={(body) => store.change({ body })} />

      {options?.data ? (
        <>
          <LabelChoice names={knownLabels} />
          {options.data.milestones.length > 0 && (
            <label className="block text-xs text-zinc-700">
              Milestone
              <select
                value={form.milestone ?? ''}
                onChange={(event) => store.change({ milestone: event.target.value ? Number(event.target.value) : null })}
                className="ui-input mt-1.5 block w-full"
              >
                <option value="">None</option>
                {options.data.milestones.map((milestone) => (
                  <option key={milestone.number} value={milestone.number}>
                    {milestone.title}
                  </option>
                ))}
              </select>
            </label>
          )}
        </>
      ) : options?.error ? (
        <p className="break-words text-zinc-700">Labels and milestones could not be loaded, so you can add them later. {options.error}</p>
      ) : (
        form.repository && <p className="text-zinc-600">Loading labels…</p>
      )}

      {createError && (
        <p role="alert" className="break-words text-rose-700">
          Not created. {createError}
        </p>
      )}
    </Dialog>
  );
};
