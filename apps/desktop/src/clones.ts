import { KeyedLock } from './keyed-lock';

// GitHub names are case-insensitive, and so are the clone paths on macOS and Windows
export const cloneKey = (owner: string, repo: string) => `${owner}/${repo}`.toLowerCase();
export const prKey = (owner: string, repo: string, prNumber: number) => `${cloneKey(owner, repo)}/${prNumber}`;

/** Work on one clone runs one at a time. */
export const cloneLock = new KeyedLock();

/** Base branch of each prepared PR as GitHub reported it. The UI's value may predate a retarget. */
export const preparedTargets = new Map<string, string>();
