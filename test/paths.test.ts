import { describe, expect, it } from 'vitest';
import { fuzzyScore, matchByName, readDrop, toRepoPath } from '../ui/src/paths.js';

const dt = (data: Record<string, string>, files: { name: string }[] = []) => ({
  types: Object.keys(data),
  getData: (t: string) => data[t] ?? '',
  files,
});

describe('dropped files', () => {
  it('reads VS Code drags, uri-lists, plain paths and Finder files', () => {
    expect(readDrop(dt({ resourceurls: JSON.stringify(['file:///Users/me/app/src/a%20b.ts']) }))).toEqual([{ abs: '/Users/me/app/src/a b.ts', name: 'a b.ts' }]);
    expect(readDrop(dt({ 'text/uri-list': '# comment\nfile:///Users/me/app/src/x.ts#L10-L20' }))).toEqual([
      { abs: '/Users/me/app/src/x.ts', name: 'x.ts', lines: [10, 20] },
    ]);
    expect(readDrop(dt({ 'text/plain': '/Users/me/app/src/x.ts:7-9' }))).toEqual([{ abs: '/Users/me/app/src/x.ts', name: 'x.ts', lines: [7, 9] }]);
    expect(readDrop(dt({ 'text/plain': 'just some text' }))).toEqual([]);
    expect(readDrop(dt({}, [{ name: 'schema.sql' }]))).toEqual([{ abs: null, name: 'schema.sql' }]);
  });

  it('maps absolute paths into the repo', () => {
    expect(toRepoPath('/Users/me/app/src/x.ts', '/Users/me/app')).toBe('src/x.ts');
    expect(toRepoPath('/Users/me/other/x.ts', '/Users/me/app')).toBeNull();
    expect(toRepoPath('/private/tmp/r/src/x.ts', '/tmp/r')).toBe('src/x.ts');
    expect(toRepoPath('C:\\code\\app\\src\\x.ts', 'C:\\code\\app')).toBe('src/x.ts');
  });

  it('matches names and ranks fuzzy results', () => {
    expect(matchByName('x.ts', ['src/x.ts', 'lib/x.ts', 'src/xx.ts'])).toEqual(['src/x.ts', 'lib/x.ts']);
    const files = ['src/receipt/issueReceipt.ts', 'src/project/createProject.ts', 'README.md'];
    const ranked = files.filter((f) => fuzzyScore('issue', f) >= 0).sort((a, b) => fuzzyScore('issue', b) - fuzzyScore('issue', a));
    expect(ranked[0]).toBe('src/receipt/issueReceipt.ts');
    expect(fuzzyScore('srcprj', 'src/project/createProject.ts')).toBeGreaterThan(0);
    expect(fuzzyScore('zzz', 'README.md')).toBe(-1);
  });
});
