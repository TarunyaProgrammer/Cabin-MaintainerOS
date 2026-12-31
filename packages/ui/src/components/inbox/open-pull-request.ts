import type { ItemRef } from '@cabin/shared';
import { openOnGitHub } from '../../lib/github';
import { repositoryName } from '../../lib/inbox';

export const openPullRequest = (ref: ItemRef, page: '' | '/files' = ''): void =>
  openOnGitHub(repositoryName(ref), `/pull/${ref.number}${page}`);
