import { KeyedLock } from './keyed-lock';

// GitHub names are case-insensitive, and so are the clone paths on macOS and Windows
export const cloneKey = (owner: string, repo: string) => `${owner}/${repo}`.toLowerCase();

/** Work on one clone runs one at a time. */
export const cloneLock = new KeyedLock();
