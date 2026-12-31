import { describe, expect, it } from 'vitest';
import {
  AssigneesSchema,
  isAppUrl,
  OwnerSchema,
  PrNumberSchema,
  RepoNameSchema,
  TargetBranchSchema,
  toSafeExternalUrl,
} from '../src/validators';

const accepts = (schema: { safeParse(value: unknown): { success: boolean } }, values: unknown[]) =>
  values.map((value) => schema.safeParse(value).success);

describe('argument schemas', () => {
  it('limits owners and repository names to safe characters', () => {
    expect(accepts(OwnerSchema, ['octo-org', 'user_corp', '..', '-x', 'a/b', '', 'a\n'])).toEqual([
      true, true, false, false, false, false, false,
    ]);
    expect(accepts(RepoNameSchema, ['Dynamic_Island', '.github', '.', '..', '../x', 'a b'])).toEqual([
      true, true, false, false, false, false,
    ]);
  });

  it('accepts only positive integer PR numbers', () => {
    expect(accepts(PrNumberSchema, [1, 0, -1, 1.5, '1', NaN])).toEqual([true, false, false, false, false, false]);
  });

  it('accepts an empty branch but not option-like or malformed ones', () => {
    expect(accepts(TargetBranchSchema, ['', 'release/1.x', '--upload-pack=x', 'a..b', 'a b', 'a:b'])).toEqual([
      true, true, false, false, false, false,
    ]);
  });

  it('accepts bot logins as assignees', () => {
    expect(accepts(AssigneesSchema, [['helper[bot]'], [], ['a b']])).toEqual([true, false, false]);
  });
});

describe('toSafeExternalUrl', () => {
  it('allows https links only, without credentials', () => {
    expect(toSafeExternalUrl('https://github.com/o/r/pull/1')).toBe('https://github.com/o/r/pull/1');
    expect(toSafeExternalUrl('https://example.com/docs')).toBe('https://example.com/docs');
    const rejected = [
      'http://github.com',
      'file:///etc/passwd',
      'javascript:alert(1)',
      'vscode://file/x',
      'https://user:pass@github.com',
      'https://github.com@evil.example',
      'not a url',
      `https://github.com/${'a'.repeat(3000)}`,
      undefined,
    ];
    expect(rejected.map(toSafeExternalUrl)).toEqual(rejected.map(() => null));
  });
});

describe('isAppUrl', () => {
  it('matches the development origin and the exact packaged file', () => {
    expect(isAppUrl('http://localhost:5173/#/queue', 'http://localhost:5173')).toBe(true);
    expect(isAppUrl('http://localhost:5174/', 'http://localhost:5173')).toBe(false);
    expect(isAppUrl('http://localhost:5173.evil.example/', 'http://localhost:5173')).toBe(false);
    const packaged = 'file:///Applications/Cabin.app/ui/dist/index.html';
    expect(isAppUrl(`${packaged}#/history`, packaged)).toBe(true);
    expect(isAppUrl('file:///tmp/index.html', packaged)).toBe(false);
    expect(isAppUrl('', packaged)).toBe(false);
  });
});
