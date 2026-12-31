import type { ItemRef } from '@cabin/shared';
import { errorMessage } from '../../lib/errors';
import { useCabinStore } from '../../store';

export const openPullRequest = (ref: ItemRef, page: '' | '/files' = ''): void => {
  const url = `https://github.com/${encodeURIComponent(ref.owner)}/${encodeURIComponent(ref.repo)}/pull/${ref.number}${page}`;
  window.electronAPI.openExternal(url).catch((err) => {
    useCabinStore.setState({ error: errorMessage(err), errorSource: 'open-link' });
  });
};
