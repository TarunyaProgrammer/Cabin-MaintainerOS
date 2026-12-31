import React, { useEffect } from 'react';
import { useAutomationStore } from '../../automation-store';
import { isWaitingForDecision } from '../../lib/automation';

/** Lives in the sidebar, so it also keeps the store up to date. */
export const AutomationCount: React.FC<{ inverted: boolean }> = ({ inverted }) => {
  const count = useAutomationStore((state) => state.proposals.filter(isWaitingForDecision).length);
  const load = useAutomationStore((state) => state.load);

  useEffect(() => {
    void load();
    return window.electronAPI.onAutomationUpdated(() => void load());
  }, []);

  if (count === 0) return null;
  return (
    <span className={`ui-count absolute -top-0.5 right-0 wide:static wide:ml-auto ${inverted ? '!bg-onInk !text-ink' : ''}`}>
      {count}
      <span className="sr-only"> waiting for approval</span>
    </span>
  );
};
