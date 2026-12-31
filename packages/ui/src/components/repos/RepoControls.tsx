import React from 'react';
import { ArrowDown, ArrowUp, ArrowUpRight, Eye, EyeOff, FolderOpen, MoreHorizontal, Star, Unlink } from 'lucide-react';
import type { RepoOverview, Repository } from '@cabin/shared';
import { openOnGitHub } from '../../lib/github';
import { isHidden, isStarred, repoId } from '../../lib/repos';
import { useCabinStore } from '../../store';
import { useWorkspaceStore } from '../../workspace-store';
import { Popover } from '../ui/Popover';

export const StarButton: React.FC<{ id: string }> = ({ id }) => {
  const starred = useWorkspaceStore((state) => isStarred(state.prefs, id));
  const toggleStar = useWorkspaceStore((state) => state.toggleStar);
  return (
    <button
      type="button"
      aria-pressed={starred}
      aria-label={`Star ${id}`}
      title={starred ? 'Starred. Starred repositories come first.' : 'Star to keep it at the top'}
      onClick={() => void toggleStar(id)}
      className="ui-icon-button !h-7 !w-7"
    >
      <Star className={`h-4 w-4 ${starred ? 'fill-ink text-ink' : ''}`} strokeWidth={1.4} aria-hidden />
    </button>
  );
};

interface RepoMenuProps {
  repo: RepoOverview;
  clone?: Repository;
  /** Left out while the list cannot be reordered. */
  onMove?: (delta: 1 | -1) => void;
}

const MenuItem: React.FC<{ icon: React.ElementType; onSelect: () => void; children: React.ReactNode }> = ({
  icon: Icon,
  onSelect,
  children,
}) => (
  <button type="button" role="menuitem" onClick={onSelect} className="ui-menu-item">
    <Icon className="h-4 w-4 shrink-0" strokeWidth={1.4} aria-hidden />
    {children}
  </button>
);

export const RepoMenu: React.FC<RepoMenuProps> = ({ repo, clone, onMove }) => {
  const id = repoId(repo);
  const hidden = useWorkspaceStore((state) => isHidden(state.prefs, id));
  const toggleHidden = useWorkspaceStore((state) => state.toggleHidden);
  const { openLocalFolder, deleteRepository } = useCabinStore();
  return (
    <Popover
      label={`Actions for ${id}`}
      trigger={(props) => (
        <button type="button" {...props} aria-label={`Actions for ${id}`} title="More" className="ui-icon-button !h-7 !w-7">
          <MoreHorizontal className="h-4 w-4" strokeWidth={1.4} aria-hidden />
        </button>
      )}
    >
      {(close) => {
        const item = (icon: React.ElementType, text: string, action: () => void) => (
          <MenuItem
            icon={icon}
            onSelect={() => {
              close();
              action();
            }}
          >
            {text}
          </MenuItem>
        );
        return (
          <>
            {item(ArrowUpRight, 'Open on GitHub', () => openOnGitHub(id))}
            {onMove && item(ArrowUp, 'Move up', () => onMove(-1))}
            {onMove && item(ArrowDown, 'Move down', () => onMove(1))}
            {clone && item(FolderOpen, 'Open local folder', () => void openLocalFolder(clone.owner, clone.name))}
            {clone && item(Unlink, 'Forget local clone', () => void deleteRepository(clone.id))}
            {item(hidden ? Eye : EyeOff, hidden ? 'Show again' : 'Hide', () => void toggleHidden(id))}
          </>
        );
      }}
    </Popover>
  );
};
