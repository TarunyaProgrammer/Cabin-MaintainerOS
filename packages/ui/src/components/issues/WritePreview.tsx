import React, { useId, useState } from 'react';
import { Markdown } from '../Markdown';

interface WritePreviewProps {
  label: string;
  value: string;
  placeholder?: string;
  rows: number;
  disabled?: boolean;
  textareaRef?: React.Ref<HTMLTextAreaElement>;
  onChange: (value: string) => void;
  onKeyDown?: (event: React.KeyboardEvent<HTMLTextAreaElement>) => void;
}

/** Markdown field that can show how the text will look. */
export const WritePreview: React.FC<WritePreviewProps> = ({
  label,
  value,
  placeholder,
  rows,
  disabled,
  textareaRef,
  onChange,
  onKeyDown,
}) => {
  const id = useId();
  const [preview, setPreview] = useState(false);
  const showPreview = preview && value.trim() !== '';
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between">
        <label htmlFor={id} className="text-xs text-zinc-700">
          {label}
        </label>
        <button
          type="button"
          aria-pressed={showPreview}
          disabled={!value.trim()}
          onClick={() => setPreview(!showPreview)}
          className="ui-focus rounded text-xs text-zinc-700 underline-offset-4 hover:underline disabled:text-zinc-500 disabled:no-underline"
        >
          {showPreview ? 'Write' : 'Preview'}
        </button>
      </div>
      {showPreview ? (
        <div className="max-h-80 overflow-y-auto rounded-2xl border border-zinc-300 bg-surface px-4 py-2.5" style={{ minHeight: rows * 20 + 22 }}>
          <Markdown>{value}</Markdown>
        </div>
      ) : (
        <textarea
          id={id}
          ref={textareaRef}
          rows={rows}
          value={value}
          maxLength={65_536}
          readOnly={disabled}
          placeholder={placeholder}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={onKeyDown}
          className="ui-input block w-full resize-y select-text"
        />
      )}
    </div>
  );
};
