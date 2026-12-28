import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MOTION_ALIASES, ONE_SIDED, figureBody, findMotion, motionKey } from './exerciseMotion';
import { MOTION_IDS, MOTION_VERSION } from './exerciseMotionIndex';

const manifest = JSON.parse(readFileSync('public/motion/manifest.json', 'utf8'));

describe('findMotion', () => {
  it.each([
    ['Romanian Deadlift', 'barbell-romanian-deadlift'],
    ['Barbell Back Squat', 'barbell-squat'],
    ['Deadlift', 'barbell-deadlift'],
    ['Bench Press', 'barbell-bench-press'],
    ['Face Pulls', 'cable-rope-face-pulls'],
    ['Overhead Press', 'barbell-overhead-press'],
    ['Pull-Ups', 'pull-ups'],
    ['Push-Ups', 'push-up'],
    ['Incline Dumbbell Press', 'dumbbell-incline-bench-press'],
    ['DB Reverse Lunge', 'dumbbell-reverse-lunge'],
    ['KB Goblet Squat', 'kettlebell-goblet-squat'],
    ['Kettlebell Swings', 'kettlebell-swing'],
    ['Walking Lunges', 'walking-lunge'],
    ['Dumbbell Chest Flyes', 'dumbbell-chest-fly'],
    ['Bent-Over Barbell Rows', 'barbell-bent-over-row'],
    ['Pull-Ups (or Band-Assisted)', 'pull-ups'],
    ['Rowing Intervals (500m x 4)', 'rowing-intervals'],
    ['Hip Thrust', 'barbell-hip-thrust'],
    ['Glute Bridge', 'glute-bridge'],
    ['Bulgarian Split Squat', 'bulgarian-split-squat'],
    ['Hammer Curls', 'dumbbell-hammer-curl'],
    ['Pendlay Rows', 'pendlay-row'],
    ['Hollow Hold', 'hollow-body-hold'],
    ['Thrusters', 'barbell-thruster'],
    ['Assault Bike Finisher', 'assault-bike'],
    ['Dumbbell Floor Press', 'floor-press'],
    ['Push Press', 'barbell-push-press'],
    ['Push press', 'barbell-push-press'],
    ['Kettlebell High Pulls', 'kettlebell-high-pull'],
    ['KB High Pull', 'kettlebell-high-pull'],
    ['Burpees', 'burpee'],
    ['Banded Lateral Walk', 'banded-lateral-walk'],
    ['Lateral Band Walks', 'banded-lateral-walk'],
    ['Double-Unders', 'double-unders'],
    ['Glute Bridge Hold', 'glute-bridge-hold'],
    ['Banded Tricep Pushdown', 'banded-tricep-pushdown'],
    ['Jumping Lunges', 'jumping-lunges'],
    ['Jumping Lunges (each leg)', 'jumping-lunges'],
    ['Goblet Squat (Heel Elevated)', 'heel-elevated-goblet-squat'],
    ['Seated DB Arnold Press', 'seated-dumbbell-arnold-press'],
    ['Dumbbell Arnold Press', 'arnold-press'],
    ['Dumbbell Romanian Deadlift', 'dumbbell-romanian-deadlift'],
    ['DB RDL', 'dumbbell-romanian-deadlift'],
    ['Sled Push', 'sled-push-pull'],
    ['Weight Sled Push', 'sled-push-pull'],
    ['Suitcase Carry', 'dumbbell-suitcase-carry'],
    ['Box Step-Up', 'bodyweight-step-up'],
    ['Assault Bike Intervals', 'assault-bike'],
  ])('%s is %s', (name, id) => {
    expect(findMotion(name)).toEqual({ id });
  });

  it.each([
    'Face Yoga',
    'Dumbbell Snatches', // left out: no frame reads as a snatch
    'Post-Workout Stretch',
    'Mobility Primer (5-10 min)',
    'Jaw Release',
    'Brisk Walk',
    'Incline Treadmill Walk (Zone 2)',
    'Power Snatch + Overhead Squat',
    'AMRAP: 20 Thrusters + 20 Pull-Ups',
    'Rower or Incline Walk (Zone 2)',
    'Plank + Hollow Body',
    'Chin + Jawline',
    'Barbell Complex (Squat + Press)', // two lifts in a row, and a thruster is not that
    'Barbell Complex (Clean + Press)',
    'DB Push Press + Row',
    'Single-Arm Kettlebell High Pull', // ours is two-handed
    'Banded Tricep Extension', // pushdown or overhead: the name does not say
    'Two-DB Heel-Elevated Squat', // where the dumbbells are held is not said
    'Box Jump Overs',
    'Ring Dips',
    'Trap Bar Romanian Deadlift',
    'Squat to Reach',
    'Burpee Pull-Ups',
    'Jumping Pull-Ups',
    '',
    undefined,
  ])('%s matches nothing', (name) => {
    expect(findMotion(name)).toBeNull();
  });

  it('ignores case, hyphens, plurals and where the implement is named', () => {
    expect(motionKey('Incline DB Curls')).toBe(motionKey('dumbbell incline curl'));
    expect(motionKey('Chin-Ups')).toBe(motionKey('chin up'));
    expect(motionKey('Leg Curl')).not.toBe(motionKey('Curl Leg'));
  });

  it('never gives one alias to two movements', () => {
    const owners = new Map();
    for (const [id, names] of Object.entries(MOTION_ALIASES)) {
      for (const name of names) owners.set(motionKey(name), (owners.get(motionKey(name)) ?? new Set()).add(id));
    }
    expect([...owners].filter(([, ids]) => ids.size > 1)).toEqual([]);
  });
});

describe('a note about sides', () => {
  it.each([
    'Romanian Deadlift (each leg)',
    'Barbell Back Squat (per side)',
    'Leg Press (each leg)',
    'Standing Calf Raise (per leg)',
    'Hammer Curls (each arm)',
    'Glute Bridge (each arm)',
  ])('%s shows no two-sided figure', (name) => {
    expect(findMotion(name)).toBeNull();
  });

  it.each([
    ['Glute Bridge (each leg)', 'single-leg-glute-bridge'],
    ['Glute Bridges (per side)', 'single-leg-glute-bridge'],
    ['Single Leg Glute Bridge (each leg)', 'single-leg-glute-bridge'],
    ['Reverse Lunge (each leg)', 'bodyweight-reverse-lunge'],
    ['Bulgarian Split Squat (per leg)', 'bulgarian-split-squat'],
    ['Dumbbell Row (each arm)', 'dumbbell-single-arm-row'],
    ['Side Plank (each side)', 'elbow-side-plank'],
    ['Russian Twist (per side)', 'bodyweight-russian-twist'],
  ])('%s is %s', (name, id) => {
    expect(findMotion(name)).toEqual({ id });
  });

  it('keeps the other harmless notes', () => {
    expect(findMotion('Romanian Deadlift (heavy)')).toEqual({ id: 'barbell-romanian-deadlift' });
    expect(findMotion('Plank (3 x 45 sec)')).toEqual({ id: 'front-plank-on-elbows' });
    expect(findMotion('Rowing Intervals (500 m  x 4)')).toEqual({ id: 'rowing-intervals' });
  });
});

// Names come from agents and are drawn for every group member, so none may stall the page.
describe('hostile names', () => {
  it.each([
    ['repeated sets in a note', `Row (5${' x5'.repeat(30)} kg)`],
    ['more repeated sets', `Row (5${' x5'.repeat(1600)} kg)`],
    ['digits and units', `Row (${'5 m '.repeat(500)}!)`],
    ['spaced dashes', `Row (1${' - 1'.repeat(1200)} ?)`],
    ['unclosed brackets', '('.repeat(5000)],
    ['nested brackets', `Row ${'('.repeat(2500)}${')'.repeat(2500)}`],
    ['many notes', `Row ${'(heavy) '.repeat(600)}`],
    ['plurals', `${'sses'.repeat(1250)}!`],
    ['apostrophes and marks', `${"'-".repeat(2500)}`],
    ['one long word', 'a'.repeat(5000)],
  ])('%s is answered at once', (_label, name) => {
    findMotion('squat'); // build the table first
    const start = performance.now();
    findMotion(name);
    expect(performance.now() - start).toBeLessThan(100);
  });
});

describe('the built library', () => {
  it('has a manifest entry for every id in the index and alias table', () => {
    expect(manifest.version).toBe(MOTION_VERSION);
    expect([...MOTION_IDS].sort()).toEqual(Object.keys(manifest.exercises).sort());
    for (const id of Object.keys(MOTION_ALIASES)) expect(manifest.exercises[id], id).toBeDefined();
    for (const id of ONE_SIDED) expect(manifest.exercises[id], id).toBeDefined();
  });

  it('has the clip and the still of every movement for both bodies', () => {
    const missing = MOTION_IDS.flatMap((id) =>
      ['male', 'female'].flatMap((body) => [`clips/${id}-${body}.swm`, `stills/${id}-${body}.webp`]),
    ).filter((path) => !existsSync(`public/motion/${path}`));
    expect(missing).toEqual([]);
  });
});

describe('figureBody', () => {
  it('draws the female body only when the profile says so', () => {
    expect(figureBody({ gender: 'female' })).toBe('female');
    expect(figureBody({ gender: 'male' })).toBe('male');
    expect(figureBody(null)).toBe('male');
  });
});
