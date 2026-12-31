import React from 'react';
import { Check } from 'lucide-react';
import { Avatar } from '../ui/Avatar';
import type { RowSelection } from './useReviewSelection';

interface SelectableAvatarProps {
  login: string;
  url?: string | null;
  /** Names the pull request for screen readers. */
  name: string;
  selection: RowSelection;
}

/**
 * The round checkbox for AI reviews lies over the avatar. It has another shape and place than the square one
 * that merges dependency updates. The row needs the class "group/row".
 */
export const SelectableAvatar: React.FC<SelectableAvatarProps> = ({ login, url, name, selection }) => (
  <span className="relative inline-flex h-8 w-8 shrink-0">
    <Avatar login={login} url={url} size={32} />
    <input
      type="checkbox"
      checked={selection.checked}
      onChange={(event) => selection.onToggle((event.nativeEvent as MouseEvent).shiftKey)}
      aria-label={`Select ${name} for an AI review`}
      title="Select for an AI review (x)"
      className={`ui-focus peer absolute inset-0 h-8 w-8 cursor-pointer appearance-none rounded-full border border-zinc-500 bg-surface transition-opacity checked:border-ink checked:bg-ink ${
        selection.selecting
          ? ''
          : 'opacity-0 checked:opacity-100 focus-visible:opacity-100 group-hover/row:opacity-100 group-focus-within/row:opacity-100'
      }`}
    />
    <Check
      className="pointer-events-none absolute inset-0 m-auto h-4 w-4 text-zinc-300 opacity-0 transition-opacity peer-checked:text-onInk peer-checked:opacity-100 peer-hover:opacity-100 peer-focus-visible:opacity-100"
      strokeWidth={1.75}
      aria-hidden
    />
  </span>
);
