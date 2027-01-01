/** Accounts that cannot read a comment. "ghost" stands for deleted accounts. */
const NOT_A_PERSON = /\[bot\]$|^(ghost|unknown)$/i;

/** "@login ", or nothing when nobody would read it. */
export const mention = (login: string): string => {
  const name = login.trim();
  return !name || NOT_A_PERSON.test(name) ? '' : `@${name} `;
};

/** Starts a comment with the mention. Without one, the text gets a capital letter. */
export const addressed = (login: string, text: string): string => {
  const start = mention(login);
  return start ? start + text : text.charAt(0).toUpperCase() + text.slice(1);
};

/** True when the text says something besides the mention at its start. */
export const saysSomething = (text: string): boolean => text.trim().replace(/^@[\w-]+[\s,:]*/, '') !== '';

export interface CommitCounts {
  total: number | null;
  unsigned: number | null;
}

const unsignedText = ({ total, unsigned }: CommitCounts): string => {
  if (total === 1) return 'your commit is not signed off yet';
  if (!total || !unsigned) return 'some of your commits are not signed off yet';
  if (unsigned >= total) return `your ${total} commits are not signed off yet`;
  return `${unsigned} of your ${total} commits ${unsigned === 1 ? 'is' : 'are'} not signed off yet`;
};

export const signOffDraft = (author: string, commits: CommitCounts): string => {
  const steps = `\`\`\`\ngit rebase --signoff HEAD~${commits.total || 'N'}\ngit push --force-with-lease\n\`\`\``;
  const hint = commits.total ? '' : '\n\nN is the number of your commits.';
  return addressed(author, `${unsignedText(commits)}. Can you run this on your branch?\n\n${steps}${hint}`);
};

export const conflictsDraft = (author: string, targetBranch: string): string =>
  addressed(author, `this conflicts with \`${targetBranch}\` now. Can you rebase on the latest \`${targetBranch}\` and push again?`);
