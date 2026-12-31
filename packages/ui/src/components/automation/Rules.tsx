import React, { useState } from 'react';
import { Plus } from 'lucide-react';
import type { AutomationRule } from '@cabin/shared';
import { useAutomationStore } from '../../automation-store';
import { describeRule, isWaitingForDecision } from '../../lib/automation';
import { errorMessage } from '../../lib/errors';
import { ErrorText, listClass, smallSecondary } from './parts';
import { RuleForm } from './RuleForm';

const Switch: React.FC<{ checked: boolean; disabled: boolean; label: string; onChange: () => void }> = ({
  checked,
  disabled,
  label,
  onChange,
}) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={label}
    disabled={disabled}
    onClick={onChange}
    className={`relative h-5 w-9 shrink-0 rounded-full transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brandGreen disabled:opacity-50 ${
      checked ? 'bg-brandGreen' : 'bg-slate-400'
    }`}
  >
    <span
      className={`absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform ${
        checked ? 'translate-x-4' : ''
      }`}
    />
  </button>
);

export const Rules: React.FC = () => {
  const { rules, replies, proposals, saveRules } = useAutomationStore();
  const [editing, setEditing] = useState<AutomationRule | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState<{ id: string; message: string } | null>(null);
  const isNew = editing !== null && !rules.some((rule) => rule.id === editing.id);

  const change = async (id: string, next: AutomationRule[]) => {
    setSaving(id);
    setError(null);
    try {
      await saveRules(next);
      setDeleting(null);
    } catch (err) {
      setError({ id, message: errorMessage(err) });
    } finally {
      setSaving(null);
    }
  };

  const save = async (rule: AutomationRule) => {
    await saveRules(isNew ? [...rules, rule] : rules.map((other) => (other.id === rule.id ? rule : other)));
    setEditing(null);
  };

  const add = () =>
    setEditing({
      id: crypto.randomUUID(),
      name: '',
      enabled: false,
      trigger: 'claim_inactive',
      afterDays: 7,
      action: replies[0] ? { type: 'comment', replyId: replies[0].id } : { type: 'unassign' },
      repositories: [],
    });

  const form = editing && (
    <RuleForm key={editing.id} rule={editing} replies={replies} onSave={save} onCancel={() => setEditing(null)} />
  );

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <p className="text-zinc-700">Rules only suggest. Nothing is sent until you approve it.</p>
        <button
          type="button"
          onClick={add}
          disabled={!!editing}
          className={`${smallSecondary} flex shrink-0 items-center gap-1.5`}
        >
          <Plus className="h-3.5 w-3.5" aria-hidden />
          New rule
        </button>
      </div>

      {isNew && <div className="ui-panel px-5 py-4">{form}</div>}
      {rules.length === 0 && !isNew && <p className="text-xs text-slate-600">There are no rules yet.</p>}

      {rules.length > 0 && (
        <ul className={listClass}>
          {rules.map((rule) => {
            const count = proposals.filter((p) => p.ruleId === rule.id && isWaitingForDecision(p)).length;
            const busy = saving !== null;
            if (editing?.id === rule.id) {
              return (
                <li key={rule.id} className="px-4 py-4">
                  {form}
                </li>
              );
            }
            return (
              <li key={rule.id} className="ui-row space-y-2 px-5 py-3.5">
                <div className="flex items-start gap-4">
                  <Switch
                    checked={rule.enabled}
                    disabled={busy}
                    label={rule.name}
                    onChange={() =>
                      change(
                        rule.id,
                        rules.map((other) => (other.id === rule.id ? { ...rule, enabled: !rule.enabled } : other))
                      )
                    }
                  />
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <p className="text-sm text-zinc-900 break-words">{rule.name}</p>
                    <p className="text-xs leading-relaxed text-slate-600 break-words">{describeRule(rule, replies)}</p>
                    {count > 0 && <p className="text-zinc-900">{count} waiting for approval</p>}
                  </div>
                  <div className="ui-reveal flex shrink-0 gap-2">
                    <button
                      type="button"
                      disabled={busy || !!editing}
                      onClick={() => setEditing(rule)}
                      aria-label={`Edit ${rule.name}`}
                      className="ui-text-button"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      disabled={busy || !!editing}
                      onClick={() => setDeleting(rule.id)}
                      aria-label={`Delete ${rule.name}`}
                      className="ui-text-button"
                    >
                      Delete
                    </button>
                  </div>
                </div>
                {deleting === rule.id && (
                  <div className="flex flex-wrap items-center gap-2 pl-12 text-xs text-slate-700">
                    Delete this rule and its open suggestions?
                    <button
                      type="button"
                      autoFocus
                      disabled={busy}
                      onClick={() => change(rule.id, rules.filter((other) => other.id !== rule.id))}
                      className="ui-button-rose !px-3 !py-1.5"
                    >
                      Delete
                    </button>
                    <button type="button" onClick={() => setDeleting(null)} className={smallSecondary}>
                      Keep
                    </button>
                  </div>
                )}
                {error?.id === rule.id && <ErrorText>{error.message}</ErrorText>}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
};
