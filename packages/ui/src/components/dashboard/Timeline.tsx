import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { PullHistoryItem } from '@cabin/shared';
import { useSize } from '../../hooks';
import { openOnGitHub } from '../../lib/github';
import { itemKey, repositoryName } from '../../lib/inbox';
import type { Period } from '../../lib/period';
import { fromDashboard, reviewPath } from '../../lib/routes';
import { CAPSULE_HEIGHT, LANE_HEIGHT, layoutCapsules, pullLabel, shareLanes, type Capsule } from '../../lib/timeline';
import { Avatar } from '../ui/Avatar';

export interface TimelineRow {
  id: string;
  name: string;
  pulls: PullHistoryItem[];
}

const LABEL_WIDTH = 124;
const ROW_PADDING = 8;
const TOOLTIP_WIDTH = 280;

const STATE_STYLE: Record<Capsule['state'], string> = {
  open: 'border-ink bg-ink text-onInk hover:bg-zinc-700',
  merged: 'border-zinc-700 bg-surface text-zinc-900 hover:bg-zinc-100',
  closed: 'border-zinc-500 ui-hatched text-zinc-900',
};

const dateTime = (iso: string): string =>
  new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

interface Hint {
  capsule: Capsule;
  left: number;
  top: number;
  above: boolean;
}

const Tooltip: React.FC<{ hint: Hint }> = ({ hint: { capsule, left, top, above } }) => {
  const { pull } = capsule;
  const ended = pull.mergedAt ?? pull.closedAt;
  return (
    <div
      aria-hidden
      style={{ left, top, width: TOOLTIP_WIDTH }}
      className={`ui-popover pointer-events-none fixed z-40 px-4 py-3 ${above ? '-translate-y-full' : ''}`}
    >
      <p className="line-clamp-3 break-words text-zinc-900">
        <bdi>{pull.title}</bdi>
      </p>
      <p className="mt-1 text-xs text-zinc-600">
        {repositoryName(pull)} #{pull.number} by {pull.author}
      </p>
      <p className="text-xs text-zinc-600">
        Opened {dateTime(pull.createdAt)}
        {ended && `, ${pull.mergedAt ? 'merged' : 'closed'} ${dateTime(ended)}`}
      </p>
    </div>
  );
};

export const Timeline: React.FC<{ rows: TimelineRow[]; period: Period; now: number }> = ({ rows, period, now }) => {
  const navigate = useNavigate();
  const [viewport, size] = useSize();
  const [hint, setHint] = useState<Hint | null>(null);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [focusKey, setFocusKey] = useState<string | null>(null);

  const plotWidth = Math.max(0, size.width - LABEL_WIDTH);
  const placed = useMemo(() => {
    const layouts = rows.map((row) => ({ row, capsules: layoutCapsules(row.pulls, period, plotWidth, now) }));
    const needed = layouts.map(({ capsules }) => Math.max(1, ...capsules.map((capsule) => capsule.lane + 1)));
    const fitting = Math.floor((size.height - rows.length * ROW_PADDING) / LANE_HEIGHT);
    const shares = shareLanes(needed, fitting);
    return layouts.map(({ row, capsules }, i) => {
      const lanes = expanded.has(row.id) ? needed[i] : shares[i];
      const shown = capsules.filter((capsule) => capsule.lane < lanes);
      return { row, lanes, shown, more: capsules.length - shown.length, canCollapse: lanes > shares[i] };
    });
  }, [rows, period.start, period.end, plotWidth, size.height, now, expanded]);

  const keys = placed.flatMap(({ shown }) => shown.map((capsule) => itemKey(capsule.pull)));
  const tabbable = focusKey && keys.includes(focusKey) ? focusKey : keys[0];

  const showHint = (capsule: Capsule, element: HTMLElement) => {
    const box = element.getBoundingClientRect();
    const above = box.bottom + 130 > window.innerHeight;
    setHint({
      capsule,
      left: Math.max(8, Math.min(box.left, window.innerWidth - TOOLTIP_WIDTH - 8)),
      top: above ? box.top - 8 : box.bottom + 8,
      above,
    });
  };

  const open = ({ pull, state }: Capsule) => {
    if (state === 'open') navigate(reviewPath(pull.owner, pull.repo, pull.number), { state: fromDashboard });
    else openOnGitHub(repositoryName(pull), `/pull/${pull.number}`);
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    if (event.key === 'Escape') setHint(null);
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (!step || event.altKey) return;
    const buttons = [...event.currentTarget.querySelectorAll<HTMLElement>('[data-capsule]')];
    const next = buttons[buttons.indexOf(event.target as HTMLElement) + step];
    if (!next) return;
    event.preventDefault();
    next.focus();
  };

  const toggle = (id: string) => {
    const next = new Set(expanded);
    if (!next.delete(id)) next.add(id);
    setExpanded(next);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="relative min-h-0 flex-1">
        {period.ticks.map((tick) => (
          <span
            key={tick.at}
            aria-hidden
            className="absolute inset-y-0 border-l border-dotted border-zinc-500/60"
            style={{ left: LABEL_WIDTH + ((tick.at - period.start) / (period.end - period.start)) * plotWidth }}
          />
        ))}
        <div ref={viewport} className="relative h-full overflow-y-auto overflow-x-hidden" onScroll={() => setHint(null)}>
          {rows.length === 0 && (
            <p className="flex h-full items-center justify-center">
              <span className="rounded-full bg-surface px-5 py-2.5 text-zinc-700">No pull requests were open in this period.</span>
            </p>
          )}
          <ul onKeyDown={onKeyDown}>
            {placed.map(({ row, lanes, shown, more, canCollapse }) => (
              <li key={row.id} className="relative flex" style={{ height: lanes * LANE_HEIGHT + ROW_PADDING, paddingTop: ROW_PADDING / 2 }}>
                <div style={{ width: LABEL_WIDTH }} className="shrink-0 pr-3 pt-1.5">
                  <span title={row.id} className="block truncate text-zinc-900">
                    {row.name}
                  </span>
                  {(more > 0 || canCollapse) && (
                    <button type="button" onClick={() => toggle(row.id)} aria-expanded={canCollapse} className="ui-focus rounded text-xs text-zinc-700 underline underline-offset-4 hover:text-zinc-900">
                      {more > 0 ? `+${more} more` : 'Show fewer'}
                    </button>
                  )}
                </div>
                <ul className="relative flex-1" aria-label={row.id}>
                  {shown.map((capsule) => {
                    const { pull } = capsule;
                    const key = itemKey(pull);
                    const box = { left: capsule.left, top: capsule.lane * LANE_HEIGHT, height: CAPSULE_HEIGHT };
                    return (
                      <li key={key}>
                        {(capsule.labelSide === 'left' || capsule.labelSide === 'right') && (
                          <span
                            aria-hidden
                            className="absolute flex items-center whitespace-nowrap text-xs text-zinc-800"
                            style={{
                              top: box.top,
                              height: box.height,
                              ...(capsule.labelSide === 'right'
                                ? { left: capsule.left + capsule.width + 6 }
                                : { right: plotWidth - capsule.left + 6 }),
                            }}
                          >
                            {capsule.label}
                          </span>
                        )}
                        <button
                          type="button"
                          data-capsule
                          tabIndex={key === tabbable ? 0 : -1}
                          aria-label={`#${pull.number} ${pull.title} by ${pull.author}, ${pullLabel(pull, now)}`}
                          onClick={() => open(capsule)}
                          onMouseEnter={(event) => showHint(capsule, event.currentTarget)}
                          onMouseLeave={() => setHint(null)}
                          onFocus={(event) => {
                            setFocusKey(key);
                            if (event.currentTarget.matches(':focus-visible')) showHint(capsule, event.currentTarget);
                          }}
                          onBlur={() => setHint(null)}
                          style={{ ...box, width: capsule.width }}
                          className={`ui-focus absolute flex items-center justify-end overflow-hidden border pr-[3px] text-xs transition-colors ${
                            capsule.startsEarlier ? 'rounded-l-md rounded-r-full' : 'rounded-full'
                          } ${STATE_STYLE[capsule.state]}`}
                        >
                          {capsule.labelSide === 'inside' && (
                            <span className={`min-w-0 flex-1 truncate pl-2.5 text-left ${capsule.state === 'closed' ? '[&>span]:rounded-full [&>span]:bg-surface [&>span]:px-1.5' : ''}`}>
                              <span>{capsule.label}</span>
                            </span>
                          )}
                          <Avatar login={pull.author} url={pull.authorAvatarUrl} size={20} />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </li>
            ))}
          </ul>
        </div>
      </div>
      <div className="relative mt-1.5 h-5 shrink-0 text-xs tabular-nums text-zinc-700" aria-hidden>
        {period.ticks.map((tick) => (
          <span
            key={tick.at}
            className="absolute -translate-x-1/2 whitespace-nowrap"
            style={{ left: LABEL_WIDTH + ((tick.at - period.start) / (period.end - period.start)) * plotWidth }}
          >
            {tick.label}
          </span>
        ))}
      </div>
      {hint && <Tooltip hint={hint} />}
    </div>
  );
};
