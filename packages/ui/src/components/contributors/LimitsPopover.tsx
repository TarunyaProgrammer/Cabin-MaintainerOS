import React from 'react';
import { SlidersHorizontal } from 'lucide-react';
import { useContributorsStore } from '../../contributors-store';
import { Popover } from '../ui/Popover';
import { PolicyForm } from './PolicyForm';

/** How many issues one person may hold, and when a quiet assignee needs the maintainer. */
export const LimitsPopover: React.FC = () => {
  const policy = useContributorsStore((state) => state.policy);
  if (!policy) return null;
  return (
    <Popover
      label="Limits"
      kind="dialog"
      width={280}
      trigger={(props) => (
        <button type="button" {...props} aria-label="Limits for assigned issues" title="Limits" className="ui-icon-button">
          <SlidersHorizontal className="h-4 w-4" strokeWidth={1.4} aria-hidden />
        </button>
      )}
    >
      {() => (
        <div className="space-y-3 p-3">
          <h2 className="ui-section-title">Limits</h2>
          <PolicyForm policy={policy} />
        </div>
      )}
    </Popover>
  );
};
