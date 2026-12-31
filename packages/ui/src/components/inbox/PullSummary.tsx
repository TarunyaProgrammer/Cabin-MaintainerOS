import React from 'react';
import type { InboxItem } from '@cabin/shared';
import { repositoryName } from '../../lib/inbox';

export const PullSummary: React.FC<{ item: InboxItem }> = ({ item }) => (
  <div>
    <p className="font-semibold text-slate-900 break-words">
      <bdi>{item.title}</bdi>
    </p>
    <p className="text-xs text-slate-600 break-words">
      {repositoryName(item)} #{item.number} by {item.author}, commit{' '}
      <span className="font-mono">{item.headSha.slice(0, 7)}</span>
    </p>
  </div>
);
