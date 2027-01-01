import { beforeEach, expect, it, vi } from 'vitest';
import { mayAutoAssign, mayNotify, RepoRulesUpdateSchema } from '@cabin/shared';
import { RepoRulesService } from '../src/repo-rules-service';

const documents = new Map<string, any>();
const onUpdated = vi.fn();
const app = { owner: 'Me', repo: 'App' };
let service: RepoRulesService;

beforeEach(() => {
  documents.clear();
  onUpdated.mockClear();
  const db = {
    getDocument: async (key: string) => documents.get(key) ?? null,
    saveDocument: async (key: string, value: unknown) => void documents.set(key, value),
  };
  service = new RepoRulesService(db as any, onUpdated);
});

it('assigns nowhere and notifies everywhere until the user chooses', async () => {
  const rules = await service.get();
  expect(rules).toEqual({ autoAssign: [], notify: null });
  expect([mayAutoAssign(rules, app), mayNotify(rules, app)]).toEqual([false, true]);
});

it('keeps the field an update leaves out, also when saves overlap', async () => {
  await Promise.all([
    service.save(RepoRulesUpdateSchema.parse({ autoAssign: ['me/app'] })),
    service.save(RepoRulesUpdateSchema.parse({ notify: [] })),
  ]);
  const rules = await service.get();
  expect(rules).toEqual({ autoAssign: ['me/app'], notify: [] });
  expect([mayAutoAssign(rules, app), mayNotify(rules, app)]).toEqual([true, false]);
  expect(onUpdated).toHaveBeenLastCalledWith(rules);
  expect((await service.save({ notify: null })).notify).toBeNull();
});

it('never reads damaged data as permission to assign', async () => {
  documents.set('repo-rules', { autoAssign: ['me/app', 7], notify: ['me/app'] });
  expect(await service.get()).toEqual({ autoAssign: [], notify: ['me/app'] });
});
