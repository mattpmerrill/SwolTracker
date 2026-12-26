import { describe, expect, it } from 'vitest';
import {
  buildLedger, currentExerciseIndex, dayState, isExerciseOpen, isLastOpenSet, needsScroll,
  programRow, setCountLabel, splitFocus, withoutOverride,
} from './sessionView';

const logged = (keys) => (e, s) => keys.includes(`${e}-${s}`);
const exercises = [{ sets: 2 }, { sets: 3 }];

describe('isLastOpenSet', () => {
  it('is true only for the one set still open, in any exercise', () => {
    const last = { exerciseIndex: 0, setIndex: 1 };
    expect(isLastOpenSet(exercises, logged(['0-0', '1-0', '1-1', '1-2']), last)).toBe(true);
    expect(isLastOpenSet(exercises, logged(['0-0', '1-0', '1-1']), last)).toBe(false);
    expect(isLastOpenSet(exercises, logged([]), last)).toBe(false);
  });
});

describe('splitFocus', () => {
  it('splits a trailing bracket into a sentence-case detail', () => {
    expect(splitFocus('Upper Body (Pull Focus)')).toEqual({ title: 'Upper Body', detail: 'Pull focus' });
    expect(splitFocus('Lower (Heavy RDL)')).toEqual({ title: 'Lower', detail: 'Heavy RDL' });
  });

  it.each(['Upper Body', '(Deload)', 'Legs (A) + Core', 'Push (Heavy (5x5))', 'Pull ()', 'Push (', ''])(
    'leaves %j alone',
    (focus) => expect(splitFocus(focus)).toEqual({ title: focus, detail: '' }),
  );

  it('copes with no focus at all', () => {
    expect(splitFocus(undefined)).toEqual({ title: '', detail: '' });
  });
});

describe('currentExerciseIndex', () => {
  it('is the first exercise with a set to log, and null when all are logged', () => {
    expect(currentExerciseIndex([0, 1], exercises, logged(['0-0']))).toBe(0);
    expect(currentExerciseIndex([0, 1], exercises, logged(['0-0', '0-1']))).toBe(1);
    expect(currentExerciseIndex([0, 1], exercises, () => true)).toBeNull();
  });

  it('only looks at the indexes given, so block movements are passed over', () => {
    expect(currentExerciseIndex([1], exercises, () => false)).toBe(1);
  });
});

describe('buildLedger', () => {
  it('groups a tick per set and marks exactly one next', () => {
    const ledger = buildLedger(exercises, logged(['0-0']), 0);
    expect(ledger.groups.map((g) => g.ticks)).toEqual([['done', 'next'], ['todo', 'todo', 'todo']]);
    expect(setCountLabel(ledger)).toBe('1 of 5 sets');
    expect(ledger.merged).toBe(false);
  });

  it('falls back to the first unlogged set when no exercise is current', () => {
    expect(buildLedger(exercises, () => false, null).groups[0].ticks[0]).toBe('next');
  });

  it('merges into one bar when ticks would be under 3 px at 360 px', () => {
    const many = Array.from({ length: 12 }, () => ({ sets: 6 }));
    expect(buildLedger(many, () => false).merged).toBe(true);
    expect(buildLedger(Array.from({ length: 8 }, () => ({ sets: 4 })), () => false).merged).toBe(false);
  });

  it('is empty for a day with no exercises', () => {
    expect(buildLedger(undefined, () => false)).toMatchObject({ total: 0, merged: false, fraction: 0 });
  });
});

describe('the accordion', () => {
  it('opens the current exercise by itself', () => {
    expect(isExerciseOpen({ index: 1, currentIndex: 1 })).toBe(true);
    expect(isExerciseOpen({ index: 0, currentIndex: 1 })).toBe(false);
  });

  it('lets a tap win, so several can be open or the current one shut', () => {
    expect(isExerciseOpen({ index: 0, currentIndex: 1, manual: { 0: true } })).toBe(true);
    expect(isExerciseOpen({ index: 1, currentIndex: 1, manual: { 1: false } })).toBe(false);
  });

  it('shows a completed day closed, until tapped', () => {
    expect(isExerciseOpen({ index: 0, currentIndex: 0, dayComplete: true })).toBe(false);
    expect(isExerciseOpen({ index: 0, currentIndex: 0, dayComplete: true, manual: { 0: true } })).toBe(true);
  });

  it('keeps a swap suggestion in sight', () => {
    expect(isExerciseOpen({ index: 0, currentIndex: 1, hasAlternative: true })).toBe(true);
  });

  it('forgets the tap on a finished exercise', () => {
    expect(withoutOverride({ 0: true, 2: true }, 0)).toEqual({ 2: true });
  });

  it('scrolls only when the next exercise is out of sight', () => {
    expect(needsScroll(-20, 800)).toBe(true);
    expect(needsScroll(700, 800)).toBe(true);
    expect(needsScroll(200, 800)).toBe(false);
  });
});

describe('dayState', () => {
  const day = { weekPlanned: true, hasWorkout: true };

  it('names done, partly done, skipped, today and rest', () => {
    expect(dayState({ ...day, isDone: true })).toMatchObject({ marker: 'done', label: ', done' });
    expect(dayState({ ...day, isDone: true, isPartial: true })).toMatchObject({ marker: 'partial', label: ', partly done' });
    expect(dayState({ ...day, isMissed: true, isToday: true })).toMatchObject({ marker: 'skipped', label: ', today, skipped' });
    expect(dayState({ weekPlanned: true, hasWorkout: false })).toMatchObject({ rest: true, label: ', rest day' });
  });

  it('does not call a day of an unplanned week a rest day', () => {
    expect(dayState({ weekPlanned: false, hasWorkout: false }).rest).toBe(false);
  });
});

describe('programRow', () => {
  it('keeps the range in a program and says on its own line when it is the final week', () => {
    const strip = { kind: 'in_program', title: 'Week 8 of 8', detail: 'Oct 26 – Nov 1', eyebrow: 'Block · Final week', position: { status: 'final_week' } };
    expect(programRow(strip)).toEqual({ title: 'Week 8 of 8', detail: 'Oct 26 – Nov 1', note: 'Final week' });
  });

  it('says where the lifter stands outside a program', () => {
    expect(programRow({ kind: 'between', title: 'Oct 5 – 11', detail: '', eyebrow: 'Between programs' }).note).toBe('Between programs');
    expect(programRow({ kind: 'no_program', title: 'Oct 5 – 11', detail: '', eyebrow: '' }).note).toBe('');
  });
});
