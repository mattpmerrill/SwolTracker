import { describe, expect, it } from 'vitest';
import { coachingLine, nextSetLabel, prescriptionLine, showsPercent, splitMuscles } from './exerciseView';
import { overloadDeloadMessage, overloadIncreaseMessage } from './bodyweight';

describe('splitMuscles', () => {
  it('separates the first muscle from the rest', () => {
    expect(splitMuscles('shoulders, triceps, upper chest')).toEqual({ primary: 'Shoulders', secondary: 'Triceps, upper chest' });
    expect(splitMuscles('back')).toEqual({ primary: 'Back', secondary: '' });
    expect(splitMuscles(undefined)).toEqual({ primary: '', secondary: '' });
  });
});

describe('prescriptionLine', () => {
  it('adds the weight, or the range, only when there is one', () => {
    expect(prescriptionLine({ sets: 4, reps: '6', weights: [90, 90] })).toBe('4 × 6 at 90 lb');
    expect(prescriptionLine({ sets: 2, reps: 5, weights: [95, 115] })).toBe('2 × 5 at 95 to 115 lb');
    expect(prescriptionLine({ sets: 3, reps: '15', weights: [null] })).toBe('3 × 15');
  });

  it('caps a long reps string', () => {
    expect(prescriptionLine({ sets: 1, reps: 'as many as you can in ten minutes' })).toBe('1 × as many as you …');
  });
});

describe('coachingLine', () => {
  const rec = (type, message) => ({ type, message, exercise_name: 'Overhead Press', status_label: 'Label' });

  it('shortens the increase message the app writes', () => {
    const message = overloadIncreaseMessage({ exerciseName: 'Overhead Press', consecutiveHits: 4 });
    expect(coachingLine(rec('increase', message))).toEqual({
      instruction: 'Add 5 lb next time.', reason: 'You hit every rep 4 sessions running.', full: message, tone: 'plain',
    });
  });

  it('shortens both deload messages and marks them as down', () => {
    for (const isBodyweight of [false, true]) {
      const message = overloadDeloadMessage({ exerciseName: 'Overhead Press', consecutiveMisses: 3, isBodyweight });
      expect(coachingLine(rec('deload', message))).toMatchObject({ reason: 'You missed reps 3 sessions running.', tone: 'down' });
    }
  });

  it('shows any other message whole', () => {
    const message = 'Overhead Press: Missed reps. Shoulder pain noted, stop if it hurts.';
    expect(coachingLine(rec('deload', message))).toMatchObject({ instruction: 'Label.', reason: message });
    expect(coachingLine(rec('increase', undefined))).toMatchObject({ instruction: 'Label', reason: '' });
    expect(coachingLine(undefined)).toBeNull();
  });
});

describe('set labels', () => {
  it('shows percent on the active set and on a set with no weight', () => {
    expect(showsPercent({ percentage: 75, isActive: true, hasWeight: true })).toBe(true);
    expect(showsPercent({ percentage: 75, isActive: false, hasWeight: true })).toBe(false);
    expect(showsPercent({ percentage: 75, isActive: false, hasWeight: false })).toBe(true);
    expect(showsPercent({ percentage: undefined, isActive: true, hasWeight: true })).toBe(false);
  });

  it('says what comes next', () => {
    expect(nextSetLabel({ index: 2, weight: 90, reps: '6' })).toBe('Then set 3, 90 lb × 6');
    expect(nextSetLabel({ index: 1, weight: null, reps: '10' })).toBe('Then set 2, 10 reps');
    expect(nextSetLabel({ index: 1, weight: null, reps: 'AMRAP' })).toBe('Then set 2, AMRAP');
    expect(nextSetLabel({ index: -1 })).toBe('');
  });
});
