# ADR-010: A vendored, compressed exercise motion library

Status: accepted, 2026-12-26.

## Context

We want a figure for each exercise and a 3D form demo. `cihataykas/talktofit-3d-exercises` (commit
`f28f0b3`) has 680 movements on a male and a female body, each with worked muscles and common
mistakes. It is MIT licensed, bodies and clips included; its gym machines come from gym3d (also MIT).
Its TalktoFit name and logo are not licensed and are not used. The author has removed a whole first
version of the repository once.

## Decision

- **We own the bytes.** The data and the player code are vendored. Nothing is loaded from the
  author's servers, at run time or at build time.
- **Compressed format.** Raw data is about 290 MB. `public/motion/` is about 41 MB.
- **`three` (pinned)** is the one new dependency. It is only imported by the lazily loaded sheet.
- **Matching is exact** (`src/lib/exerciseMotion.js`): a movement's own name or a hand-written alias.
  Showing the wrong movement is worse than showing none. Combined lines, walks, mobility and face
  exercises match nothing. A note such as "(each leg)" or "(per side)" is ignored only for a movement
  that is already done one side at a time; on a two-sided one it shows the one-leg version where the
  library has it with the same equipment, and nothing otherwise.
- **No blank tiles.** A list thumbnail (`Exercise/ExerciseThumb`) without a figure, or whose still
  fails to load, shows the app mark in a muted tone.
- **One look.** `player/figure.js` holds materials, lights and framing for both the still pictures
  and the live viewer.

## Format

`.swm` is a gzip stream: `SWM1`, a uint32 header length, a JSON header, then the arrays
(`player/format.js` reads it, `scripts/motion/encode.mjs` writes it).

- Floats are int16 per channel with a float32 maximum per channel (about 13 bits used), stored as
  differences between neighbouring poses, low bytes then high bytes.
- Joint matrices are stored as quaternion and position, then turned back into matrices on load.
- Equipment normals are rounded to steps of about 4 degrees. The body texture is dropped.
- The extension is deliberately not `.gz`, so no server unpacks it in transit.
- This host answers a missing file with `index.html` and status 200, so the reader checks the magic
  bytes, the manifest must parse as JSON, and `public/sw.js` never caches an HTML answer for
  `/motion/`. Motion files have their own cache of at most 150 entries.

Error on the skin: about a millimetre; at most 5.1 mm over every form offered
(`node scripts/motion/measure.mjs <source folder>`). Where the source's skin blend sits on a knife
edge, rounding moved single vertices by up to 14 cm, so those clips keep their paths and the rig's
skin weights as float32 (`scripts/motion/exact.mjs`).

## Scope

537 movements: 526 from the source and 11 of our own (see below). Left out: suspension straps, swimming, outdoor running and riding, stretches,
mobility drills, range-of-motion and performance tests, the incline treadmill walk, 26 niche
movements (to stay under 45 MB), and the movements and mistake views that were wrong or unreadable
when looked at. `scripts/build-motion.mjs` lists each with its reason.

## Our own movements

Added 2026-12-27 for names lifters log that had no figure. They are key poses of our own, written for
the source's MIT generator and built with its MIT bodies, so the licence texts in `public/motion/`
still cover what ships. The code is in `scripts/motion/movements/` with its rebuild steps. Ten are new
ids; the eleventh is the source's burpee, reworked. None has a mistake view. `build-motion.mjs` stops
if the source has not been patched, so a plain rebuild cannot drop them.

## How to rebuild

Patch the copy first: `scripts/motion/movements/README.md`.

```bash
node scripts/build-motion.mjs <copy of the source repository> --commit f28f0b3
```

It needs playwright's Chromium and takes a few minutes. It rewrites `public/motion/` and
`src/lib/exerciseMotionIndex.js`. Per-movement picture fixes are in `scripts/motion/overrides.mjs`.
Files are requested with `?v=<hash of the content>`, so a rebuild replaces what browsers cached.

## Limits

- The movements are calculated from key poses, not recorded from a person. Fast lifts look soft, and
  the body can sink a few centimetres into a pad or the floor.
- Muscle colours show which muscles work and roughly how hard. They are not measurements.
- **It is an illustration, not medical advice.** The sheet says so.
- The repository grows by about 42 MB, and again by that much for every full rebuild that is
  committed, so rebuild only when something visible changes.
