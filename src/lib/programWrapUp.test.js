import { describe, expect, it } from 'vitest';
import { resolveCyclePosition } from '../../shared/program-cycle';
import {
  decideProgramWrapUp,
  describeProgramComplete,
  describeReviewActions,
  describeWrapUpCard,
  hasReachedFinalWeek,
  MEMBER_NEXT_PROGRAM_NOTE,
  nextProgramStartWeek,
  shouldMarkReviewed,
  summarizeCycleSessions,
  WRAP_UP,
} from './programWrapUp';

const cycle = (overrides = {}) => ({
  id: 'c1',
  gymId: 'g1',
  name: 'Strength Base',
  goal: null,
  startWeek: 5,
  weekCount: 4,
  source: 'app',
  createdBy: null,
  createdAt: null,
  reviewedAt: null,
  ...overrides,
});

// Weeks 5-8 are the program; 8 is its final week.
const positionAt = (week, cycles = [cycle()]) => resolveCyclePosition(cycles, week);
const summary = ({ scheduled = 3, remaining = 3 } = {}) => ({
  scheduledDays: Array.from({ length: scheduled }, (_, i) => `d${i}`),
  remainingDays: Array.from({ length: remaining }, (_, i) => `d${i}`),
  allAccounted: scheduled > 0 && remaining === 0,
});
const decide = (overrides) => decideProgramWrapUp({
  cyclesLoaded: true,
  position: positionAt(8),
  weekSummary: summary(),
  todayDayName: 'Monday',
  ...overrides,
});

describe('decideProgramWrapUp: the final week', () => {
  it('is due as soon as every planned day is done or skipped, whatever the weekday', () => {
    const result = decide({ weekSummary: summary({ remaining: 0 }), todayDayName: 'Monday' });
    expect(result.kind).toBe(WRAP_UP.DUE);
    expect(result.cycle.name).toBe('Strength Base');
    expect(result.unreviewed).toBe(true);
  });

  it('waits until Thursday while days are still open', () => {
    expect(decide({ todayDayName: 'Wednesday' }).kind).toBe(WRAP_UP.NONE);
    expect(decide({ todayDayName: 'Thursday' }).kind).toBe(WRAP_UP.DUE);
    expect(decide({ todayDayName: 'Sunday' }).kind).toBe(WRAP_UP.DUE);
  });

  it('does not guess from a day name it does not know', () => {
    expect(decide({ todayDayName: '' }).kind).toBe(WRAP_UP.NONE);
    expect(decide({ todayDayName: undefined }).kind).toBe(WRAP_UP.NONE);
  });

  it('a final week with nothing planned is due on Thursday but not on Monday', () => {
    const nothing = summary({ scheduled: 0, remaining: 0 });
    expect(decide({ weekSummary: nothing, todayDayName: 'Monday' }).kind).toBe(WRAP_UP.NONE);
    expect(decide({ weekSummary: nothing, todayDayName: 'Thursday' }).kind).toBe(WRAP_UP.DUE);
    expect(decide({ weekSummary: null, todayDayName: 'Friday' }).kind).toBe(WRAP_UP.DUE);
  });

  it('reports a reviewed program as such, so the card can go quiet', () => {
    const reviewed = positionAt(8, [cycle({ reviewedAt: '2026-11-27T10:00:00+00:00' })]);
    const result = decide({ position: reviewed, todayDayName: 'Friday' });
    expect(result.kind).toBe(WRAP_UP.DUE);
    expect(result.unreviewed).toBe(false);
  });

  it('is never offered earlier in the program', () => {
    expect(decide({ position: positionAt(7), weekSummary: summary({ remaining: 0 }), todayDayName: 'Saturday' }).kind)
      .toBe(WRAP_UP.NONE);
  });
});

describe('decideProgramWrapUp: after the program', () => {
  it('is complete when the program ended, nothing follows and this week has no workouts', () => {
    const result = decide({ position: positionAt(9), weekSummary: null });
    expect(result.kind).toBe(WRAP_UP.COMPLETE);
    expect(result.cycle.id).toBe('c1');
    expect(decide({ position: positionAt(12), weekSummary: summary({ scheduled: 0, remaining: 0 }) }).kind)
      .toBe(WRAP_UP.COMPLETE);
  });

  it('is not complete when a later program exists, or this week has workouts planned', () => {
    const later = positionAt(9, [cycle(), cycle({ id: 'c2', name: 'Next', startWeek: 11 })]);
    expect(decide({ position: later, weekSummary: null }).kind).toBe(WRAP_UP.NONE);
    expect(decide({ position: positionAt(9), weekSummary: summary() }).kind).toBe(WRAP_UP.NONE);
  });

  it('is complete for the most recent of several finished programs', () => {
    const cycles = [cycle(), cycle({ id: 'c0', name: 'Older', startWeek: 1, weekCount: 4 })];
    expect(decide({ position: positionAt(10, cycles), weekSummary: null }).cycle.name).toBe('Strength Base');
  });
});

describe('decideProgramWrapUp: when it must stay quiet', () => {
  it('says nothing after a failed cycles read, even if the position looks like a final week', () => {
    expect(decide({ cyclesLoaded: false, todayDayName: 'Friday' }).kind).toBe(WRAP_UP.NONE);
    expect(decide({ cyclesLoaded: false, position: positionAt(9), weekSummary: null }).kind).toBe(WRAP_UP.NONE);
  });

  it('says nothing with no program, before the first program, or without a position', () => {
    expect(decide({ position: positionAt(3, []) }).kind).toBe(WRAP_UP.NONE);
    expect(decide({ position: positionAt(1), todayDayName: 'Friday' }).kind).toBe(WRAP_UP.NONE);
    expect(decide({ position: undefined }).kind).toBe(WRAP_UP.NONE);
  });
});

describe('review marking and the next program', () => {
  it('marks only for the owner, once the final week is here, while still unreviewed', () => {
    const base = { cycle: cycle(), actualCurrentWeek: 8, isOwner: true };
    expect(shouldMarkReviewed(base)).toBe(true);
    expect(shouldMarkReviewed({ ...base, actualCurrentWeek: 12 })).toBe(true);
    expect(shouldMarkReviewed({ ...base, actualCurrentWeek: 7 })).toBe(false);
    expect(shouldMarkReviewed({ ...base, isOwner: false })).toBe(false);
    expect(shouldMarkReviewed({ ...base, cycle: cycle({ reviewedAt: '2026-11-27T10:00:00+00:00' }) })).toBe(false);
    expect(shouldMarkReviewed({ ...base, cycle: null })).toBe(false);
  });

  it('knows when the final week has been reached', () => {
    expect(hasReachedFinalWeek(cycle(), 7)).toBe(false);
    expect(hasReachedFinalWeek(cycle(), 8)).toBe(true);
    expect(hasReachedFinalWeek(cycle(), NaN)).toBe(false);
  });

  it('offers the planning button to the owner from the final week on, and a note to a member', () => {
    const at = (actualCurrentWeek, isOwner) => describeReviewActions({ cycle: cycle(), actualCurrentWeek, isOwner });
    expect(at(7, true)).toEqual({ planNext: false, memberNote: '' });
    expect(at(8, true)).toEqual({ planNext: true, memberNote: '' });
    expect(at(12, true).planNext).toBe(true);
    expect(at(8, false)).toEqual({ planNext: false, memberNote: MEMBER_NEXT_PROGRAM_NOTE });
    expect(at(7, false).planNext).toBe(false);
  });

  it('plans from the week after the program, or from this week when that week is already past', () => {
    expect(nextProgramStartWeek({ cycle: cycle(), actualCurrentWeek: 8 })).toBe(9);
    expect(nextProgramStartWeek({ cycle: cycle(), actualCurrentWeek: 9 })).toBe(9);
    expect(nextProgramStartWeek({ cycle: cycle(), actualCurrentWeek: 14 })).toBe(14);
    expect(nextProgramStartWeek({ cycle: cycle(), actualCurrentWeek: undefined })).toBe(9);
  });
});

describe('describeWrapUpCard', () => {
  const decision = { kind: WRAP_UP.DUE, cycle: cycle(), unreviewed: true };

  it('names the program and the final week, with a sentence that fits the role', () => {
    const owner = describeWrapUpCard({ decision, isOwner: true });
    const member = describeWrapUpCard({ decision, isOwner: false });
    expect(owner).toMatchObject({ programName: 'Strength Base', badge: 'Final week', buttonLabel: 'Review your program', quiet: false });
    expect(owner.body).toMatch(/choose what comes next/);
    expect(member.body).not.toMatch(/choose/);
  });

  it('goes quiet, without a body, once the program has been reviewed', () => {
    const quiet = describeWrapUpCard({ decision: { ...decision, unreviewed: false }, isOwner: true });
    expect(quiet.quiet).toBe(true);
    expect(quiet.body).toBe('');
    expect(quiet.buttonLabel).toBe('Review your program');
  });
});

describe('describeProgramComplete and summarizeCycleSessions', () => {
  const decision = { kind: WRAP_UP.COMPLETE, cycle: cycle(), unreviewed: true };
  const program = (planned) => Object.fromEntries(
    [5, 6, 7, 8, 9].map((week) => [week, { Monday: { focus: 'A', exercises: [{ name: 'x' }] }, ...(planned > 1 ? { Wednesday: { focus: 'B', exercises: [{ name: 'y' }] } } : {}) }]),
  );

  it('counts sessions only inside the program and up to the current week', () => {
    const workoutProgram = program(2);
    const isDayDone = (week, day) => week === 5 || (week === 6 && day === 'Monday');
    expect(summarizeCycleSessions({ cycle: cycle(), actualCurrentWeek: 9, workoutProgram, isDayDone })).toEqual({ planned: 8, done: 3 });
    expect(summarizeCycleSessions({ cycle: cycle(), actualCurrentWeek: 6, workoutProgram, isDayDone })).toEqual({ planned: 4, done: 3 });
  });

  it('gives an owner a result line and the planning button, a member a note instead', () => {
    const owner = describeProgramComplete({
      decision, position: positionAt(9), sessions: { planned: 16, done: 11 }, programStartDate: '2026-10-05', isOwner: true,
    });
    expect(owner).toMatchObject({ title: 'Program complete', programName: 'Strength Base', resultLine: '11 of 16 sessions done', canPlanNext: true, memberNote: '' });
    expect(owner.detail).toMatch(/^Finished last week \u00b7 /);

    const member = describeProgramComplete({
      decision, position: positionAt(11), sessions: { planned: 16, done: 11 }, programStartDate: '2026-10-05', isOwner: false,
    });
    expect(member.canPlanNext).toBe(false);
    expect(member.memberNote).toBe(MEMBER_NEXT_PROGRAM_NOTE);
    expect(member.detail).toMatch(/^Finished 3 weeks ago/);
  });

  it('stays neutral when there is nothing to count', () => {
    const result = describeProgramComplete({
      decision, position: positionAt(9), sessions: { planned: 0, done: 0 }, programStartDate: '', isOwner: true,
    });
    expect(result.resultLine).toBe('This program has ended.');
    expect(result.detail).toBe('Finished last week');
  });
});
