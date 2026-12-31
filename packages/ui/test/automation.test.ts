import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as engine from '../../../apps/desktop/src/automation/engine';
import { DEFAULT_REPLIES, DEFAULT_RULES } from '../../../apps/desktop/src/automation/defaults';
import * as templates from '../../../apps/desktop/src/automation/templates';
import { useAutomationStore } from '../src/automation-store';
import { ACTIONS_BY_TRIGGER, describeRule, localDay, PLACEHOLDERS, previewReply, WAITING_TRIGGERS } from '../src/lib/automation';

it('agrees with the main process', () => {
  expect(ACTIONS_BY_TRIGGER).toEqual(engine.ACTIONS_BY_TRIGGER);
  expect(WAITING_TRIGGERS).toEqual(engine.WAITING_TRIGGERS);
  expect(PLACEHOLDERS).toEqual(templates.PLACEHOLDERS);
  const body = '{{ author }} {{number}} {{title}} {{repo}} {{days}} {{other}}';
  const sample = { author: '@octocat', number: '42', title: '`Fix the login page`', repo: 'octocat/hello-world', days: '8' };
  expect(previewReply(body)).toBe(templates.renderTemplate(body, sample));
});

it('describes rules in words', () => {
  expect(describeRule(DEFAULT_RULES[0], DEFAULT_REPLIES)).toBe(
    'When an assigned issue has no activity for 7 days, propose to post “Claim reminder”, in all your repositories.'
  );
});

it('uses local calendar days', () => {
  expect(localDay(new Date(2026, 0, 3, 23, 59), -6)).toBe('2025-12-28');
});

describe('store', () => {
  const proposal: any = { id: 'p', status: 'pending', effect: { type: 'comment', body: 'shown' } };
  const api = { approveProposal: vi.fn(), dismissProposal: vi.fn(), getAutomation: vi.fn(), evaluateAutomation: vi.fn() };
  const store = () => useAutomationStore.getState();

  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubGlobal('window', { electronAPI: api });
    api.getAutomation.mockResolvedValue({ rules: [], replies: [], proposals: [proposal] });
    useAutomationStore.setState({ proposals: [proposal], busy: {}, drafts: {}, rowErrors: {} });
  });

  it('sends the text on screen, or the edited one, once', async () => {
    api.approveProposal.mockResolvedValue({ ...proposal, status: 'done' });
    await Promise.all([store().approve(proposal), store().approve(proposal)]);
    expect(api.approveProposal.mock.calls).toEqual([['p', 'shown']]);
    store().setDraft('p', 'edited');
    await store().approve(proposal);
    expect(api.approveProposal).toHaveBeenLastCalledWith('p', 'edited');
    expect(store().drafts).toEqual({});
  });

  it('keeps the draft and shows the error when sending could not start', async () => {
    api.approveProposal.mockRejectedValue(new Error("Error invoking remote method 'x': Error: No GitHub token"));
    store().setDraft('p', 'edited');
    expect(await store().approve(proposal)).toBeNull();
    expect(store()).toMatchObject({ rowErrors: { p: 'No GitHub token' }, drafts: { p: 'edited' }, busy: {} });
  });
});
