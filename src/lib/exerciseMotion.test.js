import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MOTION_ALIASES, figureBody, findMotion, motionKey } from './exerciseMotion';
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
  ])('%s is %s', (name, id) => {
    expect(findMotion(name)).toEqual({ id });
  });

  it.each([
    'Face Yoga',
    'Burpees', // left out: no readable picture
    'Dumbbell Snatches', // left out: no frame reads as a snatch
    'Glute Bridge Hold', // the library only has the repeated bridge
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
    'Goblet Squat (Heel Elevated)',
    'Push Press',
    'Dumbbell Romanian Deadlift',
    'Ring Dips',
    'Trap Bar Romanian Deadlift',
    'Squat to Reach',
    'Burpee Pull-Ups',
    'Jumping Pull-Ups',
    'Double-Unders',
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

describe('the built library', () => {
  it('has a manifest entry for every id in the index and alias table', () => {
    expect(manifest.version).toBe(MOTION_VERSION);
    expect([...MOTION_IDS].sort()).toEqual(Object.keys(manifest.exercises).sort());
    for (const id of Object.keys(MOTION_ALIASES)) expect(manifest.exercises[id], id).toBeDefined();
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
