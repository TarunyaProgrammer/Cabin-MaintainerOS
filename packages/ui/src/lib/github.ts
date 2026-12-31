import { useCabinStore } from '../store';
import { errorMessage } from './errors';

const open = (path: string): void => {
  window.electronAPI.openExternal(`https://github.com/${path}`).catch((err) => {
    useCabinStore.setState({ error: errorMessage(err), errorSource: 'open-link' });
  });
};

const encodePath = (id: string): string => id.split('/').map(encodeURIComponent).join('/');

/** Takes "owner/repo" and an optional page such as "/pull/12". */
export const openOnGitHub = (id: string, page = ''): void => open(`${encodePath(id)}${page}`);

export const openProfile = (login: string): void => {
  const app = /^(.+)\[bot\]$/.exec(login);
  open(app ? `apps/${encodeURIComponent(app[1])}` : encodeURIComponent(login));
};
