// The design system's banned list (docs/decisions/ADR-009-design-system.md), checked over every source file.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = fileURLToPath(new URL('../', import.meta.url));

// Folders that still carry the old design. Emptied when the redesign packages are merged.
const PENDING = [];

// Emoji that are stored data (the avatar a person picked), not decoration; and a scroll-fade mask,
// which hides the cut edge of a row and paints nothing.
const ALLOWED = {
  'components/Program/builder/PreviewScreen.jsx': ['gradient'],
  'utils/avatar.js': ['emoji'],
  'hooks/useAppBootstrap.js': ['emoji'],
  'lib/validation.test.js': ['emoji'],
  // Google's mark keeps Google's four colours on the sign-in button.
  'components/LoginPage.jsx': ['literal colour'],
};

const UTILITY = '(?:bg|text|border(?:-[trblxy])?|ring(?:-offset)?|fill|stroke|from|via|to|outline|divide|accent|caret|decoration|placeholder|shadow)';
const HUES = '(?:slate|gray|neutral|stone|red|orange-(?:50|100|200|700|800|900|950)|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)';

const RULES = {
  gradient: /(?<![\w-])bg-(?:gradient|linear|radial|conic)\b|(?:linear|radial|conic)-gradient\(/,
  shadow: /(?<![\w.-])(?:drop-)?shadow(?:-(?:2xs|xs|sm|md|lg|xl|2xl|inner|\[|[a-z]+-\d))|(?<=["'`][^"'`]* )shadow(?=[ "'`])|box-shadow\s*:(?!\s*none)|\bboxShadow\b(?!\s*[:=]\s*["'`]none)/,
  blur: /(?<![\w.-])(?:backdrop-blur|blur-(?:xs|sm|md|lg|xl|2xl|3xl|\[))|\bblur\(\s*\d/,
  hue: new RegExp(`(?<![\\w-])${UTILITY}-${HUES}(?![a-z])`),
  'arbitrary hex': /-\[#[0-9a-fA-F]{3,8}\]/,
  // `text-[hsl(..)]`, and the property form `[color:#fff]`.
  'arbitrary colour function': /-\[(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(|(?<![\w-])\[[a-z-]+:(?:#[0-9a-fA-F]{3,8}|rgba?\(|hsla?\(|oklch\()/i,
  // In an inline style, a style object or an SVG attribute a colour must be a token, not a value.
  'literal colour': /(?<![\w-])(?:color|background|backgroundColor|border\w*|outline\w*|fill|stroke|stopColor|caretColor|accentColor|textShadow)\s*[:=]\s*\{?[^,;{}"'`]*["'`][^"'`]*(?:#[0-9a-fA-F]{3,8}(?![\w-])|(?:rgba?|hsla?|oklch)\()/,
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

/** Lines of a style sheet that spell out a colour outside the @theme block, where the tokens live. */
function rawColours(css) {
  const outside = css
    .replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ''))
    .replace(/@theme[^{]*\{[^{}]*\}/g, (block) => block.replace(/[^\n]/g, ''));
  return outside
    .split('\n')
    .map((text, index) => ({ line: index + 1, text: text.trim() }))
    .filter(({ text }) => /:[^;{]*(?:#[0-9a-fA-F]{3,8}(?![\w-])|(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\()/.test(text));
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

  it('spells out colours in CSS only inside the theme block', () => {
    const violations = sourceFiles()
      .filter((file) => file.endsWith('.css'))
      .flatMap((file) => rawColours(readFileSync(join(SRC, file), 'utf8'))
        .map(({ line, text }) => `src/${file}:${line} ${text}`));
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
    ['hue', 'className="bg-slate-900"'],
    ['hue', 'className="text-gray-400"'],
    ['hue', 'className="border-neutral-700"'],
    ['hue', 'className="from-stone-100"'],
    ['arbitrary colour function', 'className="bg-[rgb(0,0,0)]"'],
    ['arbitrary colour function', 'className="text-[hsl(20_90%_50%)]"'],
    ['arbitrary colour function', 'className="border-[oklch(0.7_0.2_40)]"'],
    ['shadow', 'style={{ boxShadow: `0 0 8px ${tone}` }}'],
    ['literal colour', "style={{ color: '#fff' }}"],
    ['literal colour', "const tone = { background: 'rgba(0, 0, 0, 0.5)' };"],
    ['literal colour', 'element.style.borderColor = "#123456";'],
    ['literal colour', '<path stroke="#abc" />'],
    ['literal colour', "style={{ color: active ? '#fff' : undefined }}"],
    ['arbitrary colour function', 'className="[color:#fff]"'],
    ['uppercase tracked label', 'className="uppercase tracking-wider"'],
    ['emoji', `const icon = '${String.fromCodePoint(0x1f525)}';`],
  ])('catches %s in %s', (rule, line) => {
    expect(broken(line)).toContain(rule);
  });

  it('reads colours in CSS only inside the theme block', () => {
    const css = '@theme {\n  --color-ground: #131416;\n}\nbody { color: #fff; }\n.a {\n  background: rgb(0 0 0);\n}';
    expect(rawColours(css).map(({ line }) => line)).toEqual([4, 6]);
    expect(rawColours('@theme {\n  --color-ground: #131416;\n}\n#app { color: var(--color-ground); }')).toEqual([]);
  });

  it.each([
    'className="bg-ember text-ember-ink border-line shadow-none"',
    'input.blur(); el.addEventListener(\'blur\', onBlur)',
    'className="text-orange-400 bg-zinc-900"',
    "const href = '#add'; const id = '#cafe';",
  ])('allows %s', (line) => {
    expect(broken(line)).toEqual([]);
  });
});
