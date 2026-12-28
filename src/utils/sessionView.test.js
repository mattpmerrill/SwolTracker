import { afterEach, describe, expect, it, vi } from 'vitest';
import { DAYS_OF_WEEK } from '../constants';
import {
  buildLedger, currentExerciseIndex, finishSummary, dayState, dayStatus, isExerciseOpen, isLastOpenSet, headerToFocus, isStrayLogTap, LOG_TAP_HOLD_MS, isStrayFinishTap, isStrayEntryTap, movedOnFrom, editorSave, pressOf,
  programDayName, programRow, programToday, revealScroll, setCountLabel, splitFocus, withoutOverride,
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
});

describe('revealScroll', () => {
  const view = { viewTop: 60, viewBottom: 700 };

  it('stays put when the next set is already in view, whatever its heading does', () => {
    expect(revealScroll({ ...view, top: 600, bottom: 660 })).toBe(0);
    expect(revealScroll({ ...view, top: 60, bottom: 120, headTop: -200 })).toBe(0);
  });

  it('moves just far enough to clear the rest bar', () => {
    expect(revealScroll({ ...view, top: 681, bottom: 741 })).toBe(41);
  });

  it('brings a set above the header down to it', () => {
    expect(revealScroll({ ...view, top: -10, bottom: 50 })).toBe(-70);
  });

  it('never pushes the top of the row under the header', () => {
    expect(revealScroll({ viewTop: 60, viewBottom: 100, top: 90, bottom: 150 })).toBe(30);
  });

  it('keeps the name of a newly opened exercise on screen when the two fit', () => {
    expect(revealScroll({ ...view, top: 300, bottom: 360, headTop: -40 })).toBe(0);
    expect(revealScroll({ ...view, top: 20, bottom: 80, headTop: -230 })).toBe(-290);
    expect(revealScroll({ ...view, top: 800, bottom: 860, headTop: 500 })).toBe(160);
  });

  it('never scrolls while a weight or reps editor is open', () => {
    expect(revealScroll({ ...view, top: 681, bottom: 741, editorOpen: true })).toBe(0);
  });
});

describe('dayStatus', () => {
  const workout = { focus: 'Lower Body', exercises: [{ name: 'Squat', sets: 3 }] };
  // Week 1 is Monday 2026-11-02; week 4 is Nov 23 - 29, so this Thursday is Nov 26.
  const thursday = { week: 4, programStartDate: '2026-11-02', todayDate: '2026-11-26', workout };

  it('calls a past training day nobody finished or skipped not logged', () => {
    expect(dayStatus({ ...thursday, day: 'Tuesday' })).toBe('unlogged');
    expect(dayStatus({ ...thursday, week: 3, day: 'Sunday' })).toBe('unlogged');
  });

  it('keeps today and the future planned', () => {
    expect(dayStatus({ ...thursday, day: 'Thursday' })).toBe('planned');
    expect(dayStatus({ ...thursday, day: 'Sunday' })).toBe('planned');
    expect(dayStatus({ ...thursday, week: 5, day: 'Monday' })).toBe('planned');
  });

  it('claims nothing about a week before a program that starts next Monday', () => {
    // Saturday 2026-12-26: the week number is clamped to 1, which is still to come.
    const next = { week: 1, programStartDate: '2026-12-28', todayDate: '2026-12-26', workout };
    for (const day of DAYS_OF_WEEK) expect(dayStatus({ ...next, day })).toBe('planned');
  });

  it('leaves the days before a Thursday start neutral', () => {
    const later = { week: 1, programStartDate: '2026-12-24', todayDate: '2026-12-26', workout };
    for (const day of ['Monday', 'Tuesday', 'Wednesday']) expect(dayStatus({ ...later, day })).toBe('planned');
    expect(dayStatus({ ...later, day: 'Thursday' })).toBe('unlogged');
    expect(dayStatus({ ...later, day: 'Friday' })).toBe('unlogged');
    expect(dayStatus({ ...later, day: 'Saturday' })).toBe('planned');
  });

  it('turns over at the week boundary', () => {
    const monday = { programStartDate: '2026-12-21', todayDate: '2026-12-28', workout };
    expect(dayStatus({ ...monday, week: 1, day: 'Sunday' })).toBe('unlogged');
    expect(dayStatus({ ...monday, week: 2, day: 'Monday' })).toBe('planned');
  });

  it('claims nothing without a start date or a date for today', () => {
    expect(dayStatus({ ...thursday, day: 'Monday', programStartDate: null })).toBe('planned');
    expect(dayStatus({ ...thursday, day: 'Monday', todayDate: undefined })).toBe('planned');
  });

  it('lets what was recorded win over the date', () => {
    const past = { ...thursday, day: 'Monday' };
    expect(dayStatus({ ...past, isDone: true })).toBe('done');
    expect(dayStatus({ ...past, isDone: true, isPartial: true })).toBe('partial');
    expect(dayStatus({ ...past, isMissed: true })).toBe('missed');
    expect(dayStatus({ ...past, isDone: true, isMissed: true })).toBe('done');
  });

  it('does not call a day with sets logged but never finished not logged', () => {
    expect(dayStatus({ ...thursday, day: 'Monday', hasLogs: true })).toBe('partial');
    expect(dayStatus({ ...thursday, day: 'Thursday', hasLogs: true })).toBe('planned');
  });

  it('is rest without exercises or on a day marked as rest', () => {
    expect(dayStatus({ ...thursday, day: 'Monday', workout: undefined })).toBe('rest');
    expect(dayStatus({ ...thursday, day: 'Monday', workout: { focus: 'Legs', exercises: [] } })).toBe('rest');
    expect(dayStatus({ ...thursday, day: 'Monday', workout: { ...workout, focus: 'Rest Day' } })).toBe('rest');
  });
});

describe('programToday', () => {
  afterEach(() => { vi.unstubAllEnvs(); });

  // 03:00 UTC on the 24th is still the 23rd in Denver and Los Angeles.
  const now = new Date('2026-12-24T03:00:00Z');

  it('is the calendar date in the profile zone, so a start date is not reached early west of UTC', () => {
    vi.stubEnv('TZ', 'Europe/Berlin');
    expect(programToday('America/Denver', now)).toBe('2026-12-23');
    expect(programToday('Europe/Berlin', now)).toBe('2026-12-24');
    const workout = { focus: 'Legs', exercises: [{ name: 'Squat', sets: 3 }] };
    expect(dayStatus({ week: 1, day: 'Wednesday', programStartDate: '2026-12-24', todayDate: '2026-12-26', workout })).toBe('planned');
  });

  it('keeps a date-only start date on its own day on a device west of UTC', () => {
    vi.stubEnv('TZ', 'America/Los_Angeles');
    expect(programToday(null, now)).toBe('2026-12-23');
    const workout = { focus: 'Legs', exercises: [{ name: 'Squat', sets: 3 }] };
    const day = { week: 1, programStartDate: '2026-12-24', todayDate: '2026-12-25', workout };
    expect(dayStatus({ ...day, day: 'Wednesday' })).toBe('planned');
    expect(dayStatus({ ...day, day: 'Thursday' })).toBe('unlogged');
  });
});

describe('isStrayLogTap', () => {
  const last = { setKey: 'a', at: 1000, x: 360, y: 500, closesCard: false };
  const tap = { setKey: 'b', at: 1200, x: 360, y: 560 };

  it('lets the next set be logged quickly when nothing moved', () => {
    expect(isStrayLogTap(last, tap)).toBe(false);
    expect(isStrayLogTap(null, tap)).toBe(false);
  });

  const closing = { ...last, closesCard: true };

  it('drops a second tap on the spot after a log that changed the open card', () => {
    for (const after of [0, 100, 200, 450, 700]) {
      expect(isStrayLogTap(closing, { setKey: 'b', at: 1000 + after, x: 372, y: 488 })).toBe(true);
    }
    expect(isStrayLogTap(closing, { setKey: 'b', at: 1000 + LOG_TAP_HOLD_MS, x: 360, y: 500 })).toBe(false);
  });

  it('drops any tap for that moment: the set aimed at may have just moved away from the finger', () => {
    for (const after of [300, 500, 700]) {
      expect(isStrayLogTap(closing, { setKey: 'b', at: 1000 + after, x: 360, y: 580 })).toBe(true);
    }
    expect(isStrayLogTap(closing, { setKey: 'b', at: 1000 + LOG_TAP_HOLD_MS, x: 360, y: 580 })).toBe(false);
  });

  it('holds the keyboard after that log, whichever set it presses', () => {
    const enter = { setKey: 'b', at: 1300, x: null, y: null };
    expect(isStrayLogTap({ ...closing, x: null, y: null }, enter)).toBe(true);
  });

  it('drops a repeat on the same set, by finger or keyboard', () => {
    expect(isStrayLogTap(last, { ...tap, setKey: 'a' })).toBe(true);
    expect(isStrayLogTap({ ...last, x: null, y: null }, { setKey: 'a', at: 1100, x: null, y: null })).toBe(true);
  });

  it('drops a press on the same spot that now holds another set: the page moved', () => {
    expect(isStrayLogTap(last, { setKey: 'b', at: 1200, x: 372, y: 488 })).toBe(true);
    expect(isStrayLogTap(last, { setKey: 'b', at: 1200, x: null, y: null })).toBe(false);
  });
});

describe('isStrayFinishTap', () => {
  const last = { setKey: 'a', at: 1000, x: 360, y: 500, closesCard: true };

  it('drops the second half of a double tap, and nothing aimed or later', () => {
    expect(isStrayFinishTap(last, { at: 1200, x: 355, y: 510 })).toBe(true);
    expect(isStrayFinishTap(last, { at: 1200, x: 195, y: 500 })).toBe(false);
    expect(isStrayFinishTap(last, { at: 1000 + LOG_TAP_HOLD_MS, x: 360, y: 500 })).toBe(false);
    expect(isStrayFinishTap(null, { at: 1200, x: 360, y: 500 })).toBe(false);
  });

  it('never holds back the keyboard', () => {
    expect(isStrayFinishTap(last, pressOf({ detail: 0, timeStamp: 1100, clientX: 0, clientY: 0 }))).toBe(false);
  });
});

describe('editorSave', () => {
  const weight = { shown: 80, prescribed: 100 };

  it.each([null, '', 'abc', '-5', '0', 80, '80'])('writes nothing for %j', (draft) => {
    expect(editorSave({ ...weight, draft })).toBeUndefined();
  });

  it('saves a new number, and clears the override back at the prescription', () => {
    expect(editorSave({ ...weight, draft: '85' })).toBe(85);
    expect(editorSave({ ...weight, draft: '100' })).toBeNull();
    expect(editorSave({ draft: '45', shown: '', prescribed: null })).toBe(45);
  });

  it('keeps reps whole', () => {
    const reps = { shown: 8, prescribed: 8, whole: true };
    expect(editorSave({ ...reps, draft: '6.7' })).toBe(6);
    expect(editorSave({ ...reps, draft: '8.5' })).toBeUndefined();
    expect(editorSave({ ...reps, draft: '0.5' })).toBeUndefined();
  });
});

describe('headerToFocus', () => {
  it('stays on the header that was toggled, and moves on after the last set', () => {
    expect(headerToFocus({ index: 0 }, 2)).toBe(0);
    expect(headerToFocus({ index: 0, finished: true }, 1)).toBe(1);
    expect(headerToFocus({ index: 3, finished: true }, null)).toBe(3);
  });
});

describe('programDayName', () => {
  // 03:00 UTC on a Friday is still Thursday evening in Denver.
  const now = new Date('2026-10-02T03:00:00Z');

  it('names today in the profile zone', () => {
    expect(programDayName('America/Denver', now)).toBe('Thursday');
    expect(programDayName('Europe/Berlin', now)).toBe('Friday');
  });

  it('falls back to the device clock without a usable zone', () => {
    const local = new Date(2026, 9, 1, 12);
    expect(programDayName(null, local)).toBe('Thursday');
    expect(programDayName('Not/AZone', local)).toBe('Thursday');
  });
});

describe('dayState', () => {
  const day = { weekPlanned: true };

  it('names done, partly done, skipped, not logged, today and rest', () => {
    expect(dayState({ ...day, status: 'done' })).toMatchObject({ marker: 'done', label: ', done' });
    expect(dayState({ ...day, status: 'partial' })).toMatchObject({ marker: 'partial', label: ', partly done' });
    expect(dayState({ ...day, status: 'missed', isToday: true })).toMatchObject({ marker: 'skipped', label: ', today, skipped' });
    expect(dayState({ ...day, status: 'unlogged' })).toMatchObject({ marker: 'unlogged', label: ', not logged' });
    expect(dayState({ ...day, status: 'planned' })).toMatchObject({ marker: null, label: '' });
    expect(dayState({ ...day, status: 'rest' })).toMatchObject({ rest: true, label: ', rest day' });
  });

  it('does not call a day of an unplanned week a rest day', () => {
    expect(dayState({ weekPlanned: false, status: 'rest' }).rest).toBe(false);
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

describe('finishSummary', () => {
  const ledger = { total: 18, done: 18 };

  it('says what was done and where the week stands', () => {
    expect(finishSummary({ ledger, weekDone: 2, weekPlanned: 4 })).toBe('18 sets, 2 of 4 sessions this week.');
    expect(finishSummary({ ledger, weekDone: 4, weekPlanned: 4 })).toBe('18 sets, all 4 sessions this week.');
  });

  it('leaves out what it does not know', () => {
    expect(finishSummary({ ledger: { total: 1, done: 1 }, weekDone: 1, weekPlanned: 1 })).toBe('1 set.');
    expect(finishSummary({ ledger: { total: 0, done: 0 }, weekDone: 1, weekPlanned: 3 })).toBe('1 of 3 sessions this week.');
    expect(finishSummary({ ledger: { total: 0, done: 0 } })).toBe('');
  });
});

describe('isStrayEntryTap', () => {
  const last = { at: 1000, x: 360, y: 500 };
  const tap = { at: 1200, x: 355, y: 510 };

  it('drops only a quick second tap in the same spot with nothing done in between', () => {
    expect(isStrayEntryTap(last, tap, false)).toBe(true);
    expect(isStrayEntryTap(last, tap, true)).toBe(false);
    expect(isStrayEntryTap(last, { ...tap, at: 1541 }, false)).toBe(false);
    expect(isStrayEntryTap(last, { ...tap, x: 200 }, false)).toBe(false);
    expect(isStrayEntryTap(last, pressOf({ detail: 0, timeStamp: 1100 }), false), 'the keyboard').toBe(false);
    expect(isStrayEntryTap(null, tap, false)).toBe(false);
  });

  it('counts a scroll, or a pointer away from the tap, as having moved on', () => {
    expect(movedOnFrom(last, { type: 'wheel', clientX: 360, clientY: 500 })).toBe(true);
    expect(movedOnFrom(last, { type: 'pointercancel', clientX: 360, clientY: 500 })).toBe(true);
    expect(movedOnFrom(last, { type: 'pointermove', clientX: 360, clientY: 560 })).toBe(true);
    expect(movedOnFrom(last, { type: 'pointerdown', clientX: 100, clientY: 500 })).toBe(true);
    expect(movedOnFrom(last, { type: 'pointermove', clientX: 370, clientY: 490 })).toBe(false);
  });
});
