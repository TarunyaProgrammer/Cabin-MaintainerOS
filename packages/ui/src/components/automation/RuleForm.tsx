import React, { useState } from 'react';
import type { AutomationRule, AutomationTrigger, SavedReply } from '@cabin/shared';
import { ACTION_LABELS, ACTIONS_BY_TRIGGER, describeRule, TRIGGER_LABELS, WAITING_TRIGGERS } from '../../lib/automation';
import { errorMessage } from '../../lib/errors';
import { ErrorText, Field, smallPrimary, smallSecondary } from './parts';
import { RepositoryPicker } from './RepositoryPicker';

type Action = AutomationRule['action'];

interface Props {
  rule: AutomationRule;
  replies: SavedReply[];
  /** Rejects when the rule is refused. */
  onSave: (rule: AutomationRule) => Promise<void>;
  onCancel: () => void;
}

const createAction = (type: Action['type'], replies: SavedReply[]): Action => {
  if (type === 'comment') return { type, replyId: replies[0]?.id ?? '' };
  if (type === 'add_label') return { type, label: '' };
  return { type };
};

export const RuleForm: React.FC<Props> = ({ rule, replies, onSave, onCancel }) => {
  const [draft, setDraft] = useState(rule);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { action, trigger } = draft;
  const waits = WAITING_TRIGGERS.includes(trigger);
  const patch = (change: Partial<AutomationRule>) => setDraft((current) => ({ ...current, ...change }));

  const changeTrigger = (next: AutomationTrigger) =>
    patch({
      trigger: next,
      afterDays: WAITING_TRIGGERS.includes(next) ? Math.max(draft.afterDays, 1) : 0,
      action: ACTIONS_BY_TRIGGER[next].includes(action.type) ? action : createAction('comment', replies),
    });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await onSave({ ...draft, name: draft.name.trim() });
    } catch (err) {
      setError(errorMessage(err));
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-3">
      <Field label="Name">
        <input
          autoFocus
          required
          maxLength={80}
          value={draft.name}
          onChange={(e) => patch({ name: e.target.value })}
          className="ui-input !py-2 w-full"
        />
      </Field>
      <div className="grid gap-3 lg:grid-cols-2">
        <Field label="When">
          <select
            value={trigger}
            onChange={(e) => changeTrigger(e.target.value as AutomationTrigger)}
            className="ui-input !py-2 w-full"
          >
            {Object.entries(TRIGGER_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </Field>
        {waits && (
          <Field label="Days without activity">
            <input
              type="number"
              required
              min={1}
              max={90}
              value={draft.afterDays || ''}
              onChange={(e) => patch({ afterDays: Number(e.target.value) })}
              className="ui-input !py-2 w-full"
            />
          </Field>
        )}
        <Field label="Propose to">
          <select
            value={action.type}
            onChange={(e) => patch({ action: createAction(e.target.value as Action['type'], replies) })}
            className="ui-input !py-2 w-full"
          >
            {ACTIONS_BY_TRIGGER[trigger].map((type) => (
              <option key={type} value={type}>
                {ACTION_LABELS[type]}
              </option>
            ))}
          </select>
        </Field>
        {action.type === 'comment' && (
          <Field label="Saved reply">
            <select
              required
              value={action.replyId}
              onChange={(e) => patch({ action: { type: 'comment', replyId: e.target.value } })}
              className="ui-input !py-2 w-full"
            >
              {replies.map((reply) => (
                <option key={reply.id} value={reply.id}>
                  {reply.title}
                </option>
              ))}
            </select>
          </Field>
        )}
        {action.type === 'add_label' && (
          <Field label="Label" hint="GitHub creates the label if it does not exist.">
            <input
              required
              maxLength={50}
              value={action.label}
              onChange={(e) => patch({ action: { type: 'add_label', label: e.target.value } })}
              className="ui-input !py-2 w-full"
            />
          </Field>
        )}
      </div>
      <RepositoryPicker value={draft.repositories} onChange={(repositories) => patch({ repositories })} />
      <p className="border-l-2 border-brandGreen pl-3 text-xs leading-relaxed text-slate-700">
        {describeRule(draft, replies)}
      </p>
      {error && <ErrorText>{error}</ErrorText>}
      <div className="flex gap-2">
        <button type="submit" disabled={saving} className={smallPrimary}>
          {saving ? 'Saving…' : 'Save rule'}
        </button>
        <button type="button" disabled={saving} onClick={onCancel} className={smallSecondary}>
          Cancel
        </button>
      </div>
    </form>
  );
};
