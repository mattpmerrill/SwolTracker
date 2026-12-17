import { describe, expect, it } from 'vitest';
import {
  isBodyweightMovement,
  mergeNewMaxes,
  resolvePrescribedWeight,
  setWeightFieldState,
} from './setWeight';

describe('resolvePrescribedWeight', () => {
  const maxes = { 'Back Squat': 300 };

  it('computes a percentage row from the recorded max, rounded to 5', () => {
    expect(resolvePrescribedWeight({ name: 'Back Squat', percentages: [65] }, 0, maxes)).toBe(195);
  });

  it('uses the prescribed weight_lbs when a percentage row has no max', () => {
    expect(resolvePrescribedWeight({ name: 'Deadlift', percentages: [70], weight_lbs: 225 }, 0, maxes)).toBe(225);
  });

  it('prefers the percentage over weight_lbs when a max exists', () => {
    expect(resolvePrescribedWeight({ name: 'Back Squat', percentages: [50], weight_lbs: 100 }, 0, maxes)).toBe(150);
  });

  it('honours weight_lbs on a fixed-weight lift (no percentages)', () => {
    expect(resolvePrescribedWeight({ name: 'Goblet Squat', percentages: null, weight_lbs: 60 }, 0, {})).toBe(60);
  });

  it('prefers weight_lbs over a recorded max on a fixed-weight lift', () => {
    expect(resolvePrescribedWeight({ name: 'Back Squat', weight_lbs: 135 }, 0, maxes)).toBe(135);
  });

  it('falls back to the recorded max for a fixed-weight lift without weight_lbs', () => {
    expect(resolvePrescribedWeight({ name: 'Back Squat' }, 0, maxes)).toBe(300);
  });

  it('is null when nothing prescribes a load', () => {
    expect(resolvePrescribedWeight({ name: 'Goblet Squat' }, 0, {})).toBeNull();
    expect(resolvePrescribedWeight({ name: 'Deadlift', percentages: [70] }, 0, null)).toBeNull();
  });

  it('ignores a non-positive or non-numeric weight_lbs', () => {
    expect(resolvePrescribedWeight({ name: 'Curl', weight_lbs: 0 }, 0, {})).toBeNull();
    expect(resolvePrescribedWeight({ name: 'Curl', weight_lbs: 'heavy' }, 0, {})).toBeNull();
    expect(resolvePrescribedWeight({ name: 'Curl', weight_lbs: '25' }, 0, {})).toBe(25);
  });
});

describe('isBodyweightMovement', () => {
  it('recognises common bodyweight movements by name', () => {
    for (const name of ['Pull-Ups', 'Push-Ups', 'Dips', 'Plank', 'Sit-Ups', 'Burpees', 'Air Squat']) {
      expect(isBodyweightMovement({ name })).toBe(true);
    }
  });

  it('recognises a note that says bodyweight', () => {
    expect(isBodyweightMovement({ name: 'Reverse Lunge', note: 'Bodyweight, slow tempo' })).toBe(true);
  });

  // One careless tap on a blank row logs a set with no weight. What the lifter logged last time must
  // never be able to take the weight field away from a lift whose name does not say bodyweight.
  it.each(['Goblet Squat', 'Lat Pulldown', 'Face Pull', 'Hip Thrust', 'Reverse Lunge'])(
    'keeps the field on %s even when the last session logged no weight',
    (name) => {
      expect(isBodyweightMovement({ name }, { lastIsBodyweight: true })).toBe(false);
      expect(isBodyweightMovement({ name })).toBe(false);
    },
  );

  it('still shows an "Add weight" field for those lifts after a no-weight session', () => {
    for (const name of ['Goblet Squat', 'Lat Pulldown', 'Face Pull', 'Hip Thrust']) {
      const bodyweight = isBodyweightMovement({ name }, { lastIsBodyweight: true });
      expect(setWeightFieldState({ prescribedWeight: null, weightOverride: null, bodyweight }).kind).toBe('blank');
    }
  });

  const LOADED_OR_UNKNOWN = [
    'Dip Belt Squat', 'Dip Belt', 'Belt Squat', 'Plank Row', 'Renegade Row', 'Cable Crunch',
    'Machine Crunch', 'Weighted Dips', 'Weighted Pull-Ups', 'Dumbbell Pullover', 'Push Press',
    'Push-Up to Row', 'Goblet Squat', 'Lat Pulldown', 'Face Pull', 'Hip Thrust', 'Banded Pull-Apart',
    'Landmine Press', 'Sled Push', 'Farmer Carry',
    // A load word inside a "(...)" aside still counts: the aside is where programs put the load.
    'Dips (weighted)', 'Pull-Ups (25 lb)', 'Pull-Ups (weighted vest)', 'Chin-Ups (+10 kg)',
    'Push-Ups (banded)', 'Pull-Ups (with chains)', 'Weight Vest Push-Ups', 'Rope Crunch',
    'Cable Rope Crunch', 'Rope Pulldown', 'EZ Bar Curl', 'Trap Bar Deadlift', 'Chain Dips',
    'Battle Ropes', 'Rope Pushdown', 'Jump Rope (weighted)',
  ];
  const BODYWEIGHT = [
    'Pull-Ups', 'Pull Up', 'Chin-Ups', 'Push-Ups', 'Diamond Push-Ups', 'Dips', 'Ring Dips', 'Plank',
    'Side Plank', 'Sit-Ups', 'Crunches', 'Bicycle Crunches', 'Burpees', 'Air Squats',
    'Mountain Climbers', 'Hollow Hold', 'L-Sit', 'Handstand Push-Up', 'Jump Rope',
    // An aside that only describes how to do it does not add load.
    'Push-Ups (knees)', 'Pull-Ups (strict)', 'Dips (slow negatives)', 'Plank (hold)',
    'Jump Rope (double unders)', 'Skipping Rope',
  ];

  it.each(LOADED_OR_UNKNOWN)('shows a weight field on %s', (name) => {
    expect(isBodyweightMovement({ name })).toBe(false);
  });

  it.each(BODYWEIGHT)('shows no weight field on %s', (name) => {
    expect(isBodyweightMovement({ name })).toBe(true);
  });

  it('ignores case, hyphens, spacing and a trailing parenthetical when reading the name', () => {
    expect(isBodyweightMovement({ name: '  PULL-UPS (3 sec lower) ' })).toBe(true);
    expect(isBodyweightMovement({ name: 'Cable  Crunch (heavy)' })).toBe(false);
  });

  it('shows a field for an assisted lift or a name that gives a load', () => {
    expect(isBodyweightMovement({ name: 'Assisted Pull-Ups' })).toBe(false);
    expect(isBodyweightMovement({ name: 'Plank with 25 lb plate' })).toBe(false);
    expect(isBodyweightMovement({ name: 'Dips +45lb' })).toBe(false);
  });

  it('lets a note that says bodyweight / BW / no weight make an unknown lift bodyweight', () => {
    for (const note of ['Bodyweight, slow tempo', 'BW only', 'no weight needed']) {
      expect(isBodyweightMovement({ name: 'Reverse Lunge', note })).toBe(true);
    }
  });

  it('treats a loaded or unknown movement as loaded', () => {
    expect(isBodyweightMovement({ name: 'Goblet Squat' })).toBe(false);
    expect(isBodyweightMovement({ name: 'Dumbbell Row' })).toBe(false);
    expect(isBodyweightMovement({ name: 'Weighted Pull-Ups' })).toBe(false);
    expect(isBodyweightMovement({ name: 'Weighted Dips', note: 'Bodyweight until 3x10' })).toBe(false);
  });

  it('is loaded when weight_lbs or percentages prescribe a load', () => {
    expect(isBodyweightMovement({ name: 'Pull-Ups', weight_lbs: 25 })).toBe(false);
    expect(isBodyweightMovement({ name: 'Dips', percentages: [60] })).toBe(false);
  });
});

describe('setWeightFieldState', () => {
  it('shows the prescribed weight when there is one', () => {
    expect(setWeightFieldState({ prescribedWeight: 135, weightOverride: null, bodyweight: false }))
      .toEqual({ kind: 'weight', showAddMax: false, canAddWeight: false });
  });

  it('lets a blank row be filled in: logged blank, unticked, weight typed, ticked again', () => {
    const fresh = { prescribedWeight: null, weightOverride: null, bodyweight: false };
    expect(setWeightFieldState(fresh)).toEqual({ kind: 'blank', showAddMax: false, canAddWeight: false });
    // After the lifter types 25 the same row is a weight row, and that number is what a tick logs
    // (ExerciseCard logs override ?? prescribed).
    const filled = { ...fresh, weightOverride: 25 };
    expect(setWeightFieldState(filled)).toEqual({ kind: 'weight', showAddMax: false, canAddWeight: false });
    expect(filled.weightOverride ?? filled.prescribedWeight).toBe(25);
  });

  it('shows the lifter-entered weight even on a row that was bodyweight', () => {
    expect(setWeightFieldState({ prescribedWeight: null, weightOverride: 25, bodyweight: true }))
      .toEqual({ kind: 'weight', showAddMax: false, canAddWeight: false });
  });

  it('gives a loaded row with no weight a blank "Add weight" field', () => {
    expect(setWeightFieldState({ prescribedWeight: null, weightOverride: null, bodyweight: false }))
      .toEqual({ kind: 'blank', showAddMax: false, canAddWeight: false });
  });

  it('keeps the field AND offers Add Max on a percentage row without a max', () => {
    expect(setWeightFieldState({ prescribedWeight: null, weightOverride: null, bodyweight: false, percentage: 65 }))
      .toEqual({ kind: 'blank', showAddMax: true, canAddWeight: false });
  });

  it('offers Add Max on a percentage row that already has an override, but no max (prescribed null)', () => {
    expect(setWeightFieldState({ prescribedWeight: null, weightOverride: 185, bodyweight: false, percentage: 65 }))
      .toEqual({ kind: 'weight', showAddMax: true, canAddWeight: false });
  });

  it('shows no weight field for a bodyweight row, but still offers to add a weight', () => {
    expect(setWeightFieldState({ prescribedWeight: null, weightOverride: null, bodyweight: true }))
      .toEqual({ kind: 'none', showAddMax: false, canAddWeight: true });
  });

  it('only a bodyweight row without a weight offers + weight; once one is entered it is a weight row', () => {
    const bodyweightRow = { prescribedWeight: null, weightOverride: null, bodyweight: true };
    expect(setWeightFieldState(bodyweightRow).canAddWeight).toBe(true);
    expect(setWeightFieldState({ ...bodyweightRow, weightOverride: 25 }))
      .toEqual({ kind: 'weight', showAddMax: false, canAddWeight: false });
    expect(setWeightFieldState({ ...bodyweightRow, bodyweight: false }).canAddWeight).toBe(false);
    expect(setWeightFieldState({ ...bodyweightRow, percentage: 65 }).canAddWeight).toBe(false);
  });

  it('never prompts for a max once the row has a computed weight', () => {
    expect(setWeightFieldState({ prescribedWeight: 195, weightOverride: null, bodyweight: false, percentage: 65 }))
      .toEqual({ kind: 'weight', showAddMax: false, canAddWeight: false });
  });
});

describe('mergeNewMaxes', () => {
  it('adds a lift that was not in the session snapshot', () => {
    expect(mergeNewMaxes({ 'Back Squat': 300 }, { 'Back Squat': 300, 'Overhead Press': 95 }))
      .toEqual({ 'Back Squat': 300, 'Overhead Press': 95 });
  });

  it('never changes a lift already in the snapshot (no mid-workout re-prescribing)', () => {
    const snapshot = { 'Back Squat': 300 };
    expect(mergeNewMaxes(snapshot, { 'Back Squat': 325 })).toBe(snapshot);
  });

  it('starts from the live maxes when the snapshot is empty', () => {
    expect(mergeNewMaxes({}, { 'Back Squat': 300 })).toEqual({ 'Back Squat': 300 });
    expect(mergeNewMaxes(null, { 'Back Squat': 300 })).toEqual({ 'Back Squat': 300 });
  });

  it('returns the same object when nothing is new', () => {
    const snapshot = { 'Back Squat': 300 };
    expect(mergeNewMaxes(snapshot, null)).toBe(snapshot);
    expect(mergeNewMaxes(snapshot, {})).toBe(snapshot);
  });
});
