import React, { useEffect } from 'react';
import { useAutomationStore } from '../../automation-store';
import { isWaitingForDecision } from '../../lib/automation';

/** Lives in the sidebar, so it also keeps the store up to date. */
export const AutomationCount: React.FC<{ className: string }> = ({ className }) => {
  const count = useAutomationStore((state) => state.proposals.filter(isWaitingForDecision).length);
  const load = useAutomationStore((state) => state.load);

  useEffect(() => {
    void load();
    return window.electronAPI.onAutomationUpdated(() => void load());
  }, []);

  if (count === 0) return null;
  return (
    <span className={className}>
      {count}
      <span className="sr-only"> waiting for approval</span>
    </span>
  );
};
