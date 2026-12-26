import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Safari before 16.4 (iPhones on iOS 16.3 and older) has no regex lookbehind. A literal that uses one
// is turned into new RegExp(...) in the bundle and throws a SyntaxError when the entry loads, which
// blanks the whole app. Named groups "(?<name>" are fine and are not matched here.
const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
const FORBIDDEN = ['(?<!', '(?<='];

function walk(dir, extensions, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules') continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full, extensions, out);
    else if (extensions.some((ext) => entry.name.endsWith(ext)) && !/\.test\./.test(entry.name)) out.push(full);
  }
  return out;
}

describe('no regex lookbehind in shipped code', () => {
  const files = [
    ...walk(join(ROOT, 'src'), ['.js', '.jsx']),
    ...walk(join(ROOT, 'shared'), ['.ts']),
  ];

  it('scans a real set of files', () => {
    expect(files.length).toBeGreaterThan(50);
  });

  it('has no "(?<!" or "(?<=" (Safari before 16.4 throws at load)', () => {
    const offenders = [];
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      for (const token of FORBIDDEN) {
        if (text.includes(token)) offenders.push(`${file.slice(ROOT.length + 1)} contains ${token}`);
      }
    }
    expect(
      offenders,
      'Regex lookbehind is not supported by Safari before 16.4; it throws a SyntaxError when the app loads and blanks it on older iPhones. Use plain alternation and a second test instead.',
    ).toEqual([]);
  });
});
