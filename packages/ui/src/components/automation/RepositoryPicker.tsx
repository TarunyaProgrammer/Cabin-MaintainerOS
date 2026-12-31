import React, { useId, useState } from 'react';
import { X } from 'lucide-react';
import { useCabinStore } from '../../store';
import { smallSecondary } from './parts';

const REPOSITORY = /^[A-Za-z0-9][A-Za-z0-9-]*\/[A-Za-z0-9._-]+$/;

interface Props {
  value: string[];
  onChange: (repositories: string[]) => void;
}

export const RepositoryPicker: React.FC<Props> = ({ value, onChange }) => {
  const { repositories, reviews } = useCabinStore();
  const [input, setInput] = useState('');
  const [invalid, setInvalid] = useState(false);
  const id = useId();

  const names = [...repositories.map((r) => `${r.owner}/${r.name}`), ...reviews.map((r) => `${r.repoOwner}/${r.repoName}`)];
  const suggestions = [...new Set(names)].filter((name) => !value.includes(name)).sort();

  const add = () => {
    const name = input.trim();
    if (!name) return;
    if (!REPOSITORY.test(name)) {
      setInvalid(true);
      return;
    }
    if (!value.some((other) => other.toLowerCase() === name.toLowerCase())) onChange([...value, name]);
    setInput('');
  };

  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-xs font-semibold text-slate-700">
        Repositories
      </label>
      <div className="flex gap-2">
        <input
          id={id}
          list={`${id}-list`}
          value={input}
          placeholder="owner/repository"
          aria-invalid={invalid}
          aria-describedby={`${id}-hint`}
          onChange={(e) => {
            setInput(e.target.value);
            setInvalid(false);
          }}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            add();
          }}
          className="ui-input !py-2 min-w-0 flex-1"
        />
        <datalist id={`${id}-list`}>
          {suggestions.map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
        <button type="button" onClick={add} className={smallSecondary}>
          Add
        </button>
      </div>
      <p id={`${id}-hint`} className={`text-xs ${invalid ? 'text-red-700' : 'text-slate-500'}`}>
        {invalid
          ? 'Write it as owner/repository.'
          : value.length === 0
            ? 'All your repositories. Add some to limit this.'
            : 'Only these repositories:'}
      </p>
      {value.length > 0 && (
        <ul className="flex flex-wrap gap-1.5">
          {value.map((name) => (
            <li key={name} className="flex items-center gap-1 rounded-md bg-slate-100 py-0.5 pl-2 pr-1 text-xs text-slate-700">
              {name}
              <button
                type="button"
                aria-label={`Remove ${name}`}
                onClick={() => onChange(value.filter((other) => other !== name))}
                className="rounded p-0.5 hover:bg-slate-200"
              >
                <X className="h-3 w-3" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};
