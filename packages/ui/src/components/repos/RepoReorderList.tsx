import React, { useEffect, useRef, useState } from 'react';
import { Reorder, useDragControls } from 'framer-motion';
import { GripVertical } from 'lucide-react';
import type { RepoOverview } from '@cabin/shared';
import { isStarred, moveInGroup, repoId } from '../../lib/repos';
import { useWorkspaceStore } from '../../workspace-store';

interface RepoReorderListProps {
  /** Already in display order, starred ones first. */
  repositories: RepoOverview[];
  /** False while another sort order is active. */
  reorderable?: boolean;
  label: string;
  className?: string;
  rowClassName: string;
  renderRow: (repo: RepoOverview, handle: React.ReactNode, move: (delta: 1 | -1) => void) => React.ReactNode;
}

interface RowProps {
  id: string;
  name: string;
  className: string;
  reorderable: boolean;
  onMove: (delta: 1 | -1) => void;
  onDrop: () => void;
  children: (handle: React.ReactNode) => React.ReactNode;
}

const Row: React.FC<RowProps> = ({ id, name, className, reorderable, onMove, onDrop, children }) => {
  const controls = useDragControls();
  const handle = reorderable && (
    <button
      type="button"
      data-handle={id}
      aria-label={`Reorder ${name}. Press Option and the up or down arrow key.`}
      title="Drag to reorder"
      onPointerDown={(event) => {
        event.preventDefault();
        event.currentTarget.focus();
        controls.start(event);
      }}
      className="ui-icon-button !h-7 !w-5 cursor-grab touch-none !rounded-md !text-zinc-500 active:cursor-grabbing"
    >
      <GripVertical className="h-4 w-4" strokeWidth={1.4} aria-hidden />
    </button>
  );
  return (
    <Reorder.Item
      value={id}
      dragListener={false}
      dragControls={controls}
      onDragEnd={onDrop}
      onKeyDown={(event: React.KeyboardEvent) => {
        if (!reorderable || !event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
        event.preventDefault();
        onMove(event.key === 'ArrowUp' ? -1 : 1);
      }}
      transition={{ duration: 0.18 }}
      className={className}
    >
      {children(handle)}
    </Reorder.Item>
  );
};

/** Starred and other repositories are separate groups: a row moves inside its own group only. */
export const RepoReorderList: React.FC<RepoReorderListProps> = ({
  repositories,
  reorderable = true,
  label,
  className,
  rowClassName,
  renderRow,
}) => {
  const prefs = useWorkspaceStore((state) => state.prefs);
  const reorder = useWorkspaceStore((state) => state.reorder);
  const [dragging, setDragging] = useState<string[] | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const refocus = useRef<string | null>(null);
  const root = useRef<HTMLDivElement>(null);

  const byId = new Map(repositories.map((repo) => [repoId(repo), repo]));
  const saved = [...byId.keys()];
  const ids = dragging?.every((id) => byId.has(id)) && dragging.length === saved.length ? dragging : saved;
  const starred = ids.filter((id) => isStarred(prefs, id));
  const others = ids.filter((id) => !isStarred(prefs, id));

  // Moving a row in the document takes the focus away from it.
  useEffect(() => {
    if (!refocus.current) return;
    root.current?.querySelector<HTMLElement>(`[data-handle="${CSS.escape(refocus.current)}"]`)?.focus();
    refocus.current = null;
  });

  const save = (next: string[]) => {
    void reorder(next).then((ok) => {
      if (!ok) setAnnouncement('The new order could not be saved.');
    });
  };

  const move = (group: string[], isStarredGroup: boolean, id: string, delta: 1 | -1) => {
    const next = moveInGroup(group, id, delta);
    const name = byId.get(id)?.repo;
    const groupName = isStarredGroup ? 'starred repositories' : 'repositories';
    if (next === group) {
      setAnnouncement(`${name} is already ${delta < 0 ? 'first' : 'last'} of the ${groupName}.`);
      return;
    }
    refocus.current = id;
    setAnnouncement(`${name} moved to position ${next.indexOf(id) + 1} of ${next.length} ${groupName}.`);
    save(isStarredGroup ? [...next, ...others] : [...starred, ...next]);
  };

  const group = (own: string[], isStarredGroup: boolean) =>
    own.length > 0 && (
      <Reorder.Group
        as="ul"
        axis="y"
        values={own}
        onReorder={(next: string[]) => setDragging(isStarredGroup ? [...next, ...others] : [...starred, ...next])}
        aria-label={isStarredGroup ? `${label}, starred` : label}
        className={className}
      >
        {own.map((id) => {
          const repo = byId.get(id)!;
          const onMove = (delta: 1 | -1) => move(own, isStarredGroup, id, delta);
          return (
            <Row
              key={id}
              id={id}
              name={repo.repo}
              reorderable={reorderable}
              className={rowClassName}
              onMove={onMove}
              onDrop={() => {
                if (dragging) save(dragging);
                setDragging(null);
              }}
            >
              {(handle) => renderRow(repo, handle, onMove)}
            </Row>
          );
        })}
      </Reorder.Group>
    );

  return (
    <div ref={root} className={className}>
      {group(starred, true)}
      {group(others, false)}
      <p role="status" className="sr-only">
        {announcement}
      </p>
    </div>
  );
};
