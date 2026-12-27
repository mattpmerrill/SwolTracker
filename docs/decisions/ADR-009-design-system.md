# ADR-009: The design system is iron, chalk and three signals

Status: accepted (2026-12-26), amended 2026-12-27 (green for done, blue for Chad, confetti for a full
workout, after the first use of the live redesign). Replaces the Styling bullet's zinc, orange-red, cyan and teal palette.

## Context

The app was the default Tailwind kit: 129 gradients, 115 shadows, 11 hues, tinted cards inside
tinted cards and emoji as artwork. Every signal had the same weight, so on a phone the first set
started three quarters of the way down, and a desktop window showed a stretched phone.

## Decision

**Direction.** Iron ground, chalk text, and three colours with one meaning each. Ember means work: the
muscle being worked, the set to do now, or the single primary action of a view. Green means finished or
improved. Blue means Chad, the AI coach, and nothing else. At first finished work was chalk too, but
chalk is also the text and the selected day, so "done" did not stand out and Chad looked like any row. The
exercise figure (graphite body, dark steel, worked muscle in ember) is the app's only artwork.

**Tokens** (`src/index.css`, `@theme`)

| Token | Value | Use |
| ----- | ----- | --- |
| `ground` | `#131416` | page |
| `raise`, `raise-2` | `#1c1d20`, `#292b2f` | figure stage, thumbnails, sheets, rest bar; pressed and hover |
| `line`, `edge` | `#2e3034`, `#6a6c71` | hairlines between rows; control borders |
| `chalk`, `ash` | `#f1efea`, `#a9a8a3` | text and selected fills; secondary text |
| `ember`, `ember-ink` | `#ff5a1f`, `#1d0c04` | work; text on ember |
| `done`, `done-ink`, `done-deep` | `#34c98e`, `#04170f`, `#0b6b47` | finished or improved; text on it; the same green on chalk |
| `chad`, `chad-ink` | `#6cb2ff`, `#04152b` | the AI coach; text on it |
| `warn` | `#e3ab3f` | missed or down |
| `stop` | `#ff7b6e` | destructive, and errors |

Radii: `rounded-control` 10px, `rounded-thumb` 8px, `rounded-sheet` 16px. The zinc and orange scales
are remapped to these hues only so older markup stays on palette; new markup uses the named tokens.

**Type.** Archivo, one family, self-hosted. Titles use `type-title` (wide, 750); weights, reps,
timers and dates use `type-figure` (tabular). Sizes: 32 title, 25 weight, 20 and 17 heading, 16 body,
14 secondary, 12 only for the tab bar and day names.

**Layout.** A ledger, not cards: rows divided by hairlines, with no card inside a card. The frame is
a 56px header and four tabs at the bottom; from 1024px both become a left rail and the content column
stops at about 1110px. `main` keeps 20px of side padding, and a full-bleed section uses `-mx-5`. Anything
fixed reads `--tabbar-h` (0 on desktop), `--header-h` and `--rail-w` rather than a guessed offset.

**Controls.** `ui/Button`, `ui/IconButton`, `ui/Sheet`, `ui/Spinner`, and the classes in
`ui/styles.js`. One primary button per view. A selected choice is a chalk fill. Destructive actions
are quiet and keep their confirmation. Targets are at least 44px, focus is visible, text contrast is
at least 4.5:1, and every screen works at 360px.

**Words and motion.** Short and specific, said once. Motion only answers an action and honours
`prefers-reduced-motion`. A workout finished in full gets confetti in the theme's colours
(`lib/celebrate.js`) and a green result, once, after it is saved or queued. A state never rests on colour
alone: done has a check, part done is half filled (`ui/DayMark`).

## Banned

Gradients, shadows, blur and glows; any hue outside the tokens; arbitrary hex in a class; emoji (a
person's saved emoji avatar is data and may show); uppercase tracked labels; pills as decoration;
icons in tinted squares (an icon is a control or a state); slogans and exclamation marks; confetti
for a set, an estimated PR or a partial workout.

`src/test/designSystem.test.js` fails on the mechanical ones, naming the file and line. Its allowlist
is for stored data only.

## Consequences

A new hue or effect needs a change to this record, not an arbitrary value in a component. The one
exception to the palette is Google's sign-in mark, which keeps Google's colours.
