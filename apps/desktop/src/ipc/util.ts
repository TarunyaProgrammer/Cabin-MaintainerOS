import { shell } from 'electron';
import * as fs from 'fs';
import { z } from 'zod';
import { resolveRepoPath } from '@cabin/git';
import { OwnerSchema, RepoNameSchema, toSafeExternalUrl } from '../validators';
import { handle, IpcContext } from './context';

export function registerUtilHandlers(ctx: IpcContext): void {
  handle(ctx, 'util:open-external', z.tuple([z.string()]), async (value) => {
    const url = toSafeExternalUrl(value);
    if (!url) throw new Error('Only https links can be opened.');
    await shell.openExternal(url);
  });

  handle(ctx, 'util:open-folder', z.tuple([OwnerSchema, RepoNameSchema]), async (owner, repo) => {
    const localPath = resolveRepoPath(ctx.reposDir, owner, repo);
    if (!fs.existsSync(localPath)) {
      throw new Error(`${owner}/${repo} has not been cloned yet.`);
    }
    const error = await shell.openPath(localPath);
    if (error) throw new Error(error);
  });

  handle(ctx, 'util:play-beep', z.tuple([]), () => shell.beep());
}
