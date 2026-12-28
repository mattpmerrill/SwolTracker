# SwolTracker's own movements

`z_swoltracker.py` adds movements the source library lacks. It is Python in the style of the
library's own `motions/sets/*.py` and uses its MIT tools and bodies; the key poses are ours. Nothing
is copied from a video or another library.

Adds: barbell push press, kettlebell high pull (two hands), banded lateral walk, double-unders,
glute bridge hold, banded tricep pushdown, jumping lunges, heel-elevated goblet squat, seated
dumbbell Arnold press, dumbbell Romanian deadlift. Changes: the burpee (deeper crouch, hands no
longer hang). None of these offers a mistake view.

## Rebuild

Needs a copy of `cihataykas/talktofit-3d-exercises` at `f28f0b3`, Python 3.11 or newer with numpy,
and playwright's Chromium.

```bash
SRC=<copy of the source repository>
IDS=barbell-push-press,kettlebell-high-pull,burpee,banded-lateral-walk,double-unders,glute-bridge-hold,banded-tricep-pushdown,jumping-lunges,heel-elevated-goblet-squat,seated-dumbbell-arnold-press,dumbbell-romanian-deadlift

cp scripts/motion/movements/z_swoltracker.py "$SRC/motions/sets/"
(cd "$SRC" && python3 motions/build.py ${IDS//,/ } && python3 motions/check.py ${IDS//,/ })
git -C "$SRC" checkout data/equipment   # keep the shared equipment as released
node scripts/build-motion.mjs "$SRC" --commit f28f0b3 --only "$IDS"
```

The file sorts after every other set, so it runs last: the new movements go to the end of the
catalogue. `${IDS//,/ }` needs bash. Leave out `--only` to redraw every still.

## Changing one

Look at it before shipping: the stills and several frames, on both bodies. `check.py` prints what to
look at; `motions/see.py` draws frames (run `npm run dev -- --port 5310` in the source copy). Each
still's camera and frame are in `scripts/motion/overrides.mjs`.

## Known limits

`check.py` reports, and these are accepted after looking:

- burpee and jumping lunges: the feet move about 4 cm a step while jumping.
- banded lateral walk: the band passes about 2 cm into a shin in a few frames.

The double-under rope is thicker and lighter than the library's, so it shows on a dark tile. The check
treats ropes thinner than 8 mm, and some dark colours, as soft: keep it outside both lists so a rope
through an arm is reported.

The burpee has the jump (about t 0.82 to 0.91) and the chest to the floor (t 0.39); its still is the
jump. The library's barbell Romanian deadlift bends the knees about 40 degrees; our dumbbell one is kept
at 20 to 25.
