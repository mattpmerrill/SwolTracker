// The design system's banned list (docs/decisions/ADR-009-design-system.md), checked over every source file.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = fileURLToPath(new URL('../', import.meta.url));

// Folders that still carry the old design. Emptied when the redesign packages are merged.
const PENDING = [
  'components/Workout/',
  'components/Program/',
  'components/Maxes/',
  'components/Progress/',
  'components/Group/',
  'screens/',
  'components/AgentChat/',
  'components/Chad/',
  'components/AgentOnboarding/',
  'components/SimpleOnboarding/',
  'components/OnboardingRouter.jsx',
  'components/admin/',
  'components/FirstProgram/',
];

// Emoji that are stored data (the avatar a person picked), not decoration.
const ALLOWED = {
  'utils/avatar.js': ['emoji'],
  'hooks/useAppBootstrap.js': ['emoji'],
  'lib/validation.test.js': ['emoji'],
};

const UTILITY = '(?:bg|text|border(?:-[trblxy])?|ring(?:-offset)?|fill|stroke|from|via|to|outline|divide|accent|caret|decoration|placeholder|shadow)';
const HUES = '(?:red|orange-(?:50|100|200|700|800|900|950)|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)';

const RULES = {
  gradient: /(?<![\w-])bg-(?:gradient|linear|radial|conic)\b|(?:linear|radial|conic)-gradient\(/,
  shadow: /(?<![\w.-])(?:drop-)?shadow(?:-(?:2xs|xs|sm|md|lg|xl|2xl|inner|\[|[a-z]+-\d))|(?<=["'`][^"'`]* )shadow(?=[ "'`])|box-shadow\s*:(?!\s*none)/,
  blur: /(?<![\w.-])(?:backdrop-blur|blur-(?:xs|sm|md|lg|xl|2xl|3xl|\[))|\bblur\(\s*\d/,
  hue: new RegExp(`(?<![\\w-])${UTILITY}-${HUES}(?![a-z])`),
  'arbitrary hex': /-\[#[0-9a-fA-F]{3,8}\]/,
  'uppercase tracked label': /(?<![\w-])uppercase\b.*\btracking-|\btracking-[\w[\].-]+.*(?<![\w-])uppercase\b/,
  emoji: /\p{Emoji_Presentation}|\p{Extended_Pictographic}\uFE0F|[\u{1F000}-\u{1FAFF}]/u,
};

const isComment = (line) => /^\s*(?:\/\/|\/\*|\*|\{\/\*)/.test(line);

/** Names of the rules a line breaks. Comments may talk about a class, but not carry emoji. */
function broken(line) {
  return Object.keys(RULES).filter((rule) => (rule === 'emoji' || !isComment(line)) && RULES[rule].test(line));
}

function sourceFiles() {
  return readdirSync(SRC, { recursive: true })
    .map((entry) => relative(SRC, join(SRC, entry)).split(sep).join('/'))
    .filter((file) => /\.(?:js|jsx|css)$/.test(file) && file !== 'test/designSystem.test.js');
}

describe('design system', () => {
  it('has no banned styling or emoji', () => {
    const violations = sourceFiles()
      .filter((file) => !PENDING.some((folder) => file.startsWith(folder)))
      .flatMap((file) => readFileSync(join(SRC, file), 'utf8')
        .split('\n')
        .flatMap((line, index) => broken(line)
          .filter((rule) => !ALLOWED[file]?.includes(rule))
          .map((rule) => `src/${file}:${index + 1} ${rule}: ${line.trim().slice(0, 100)}`)));
    expect(violations).toEqual([]);
  });

  // A guard whose patterns match nothing passes forever, so prove each one still bites.
  it.each([
    ['gradient', 'className="bg-gradient-to-r"'],
    ['gradient', 'background: linear-gradient(red, blue);'],
    ['shadow', 'className="rounded shadow-lg"'],
    ['shadow', 'className="h-5 rounded-full shadow transition"'],
    ['blur', 'className="backdrop-blur-xl"'],
    ['hue', 'className="hover:bg-cyan-500/10"'],
    ['hue', 'className="border-t-red-400"'],
    ['arbitrary hex', 'className="bg-[#fff]"'],
    ['uppercase tracked label', 'className="uppercase tracking-wider"'],
    ['emoji', `const icon = '${String.fromCodePoint(0x1f525)}';`],
  ])('catches %s in %s', (rule, line) => {
    expect(broken(line)).toContain(rule);
  });

  it.each([
    'className="bg-ember text-ember-ink border-line shadow-none"',
    'input.blur(); el.addEventListener(\'blur\', onBlur)',
    'className="text-orange-400 bg-zinc-900"',
  ])('allows %s', (line) => {
    expect(broken(line)).toEqual([]);
  });
});
