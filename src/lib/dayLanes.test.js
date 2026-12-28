import { describe, expect, it } from 'vitest';
import {
  OP, describeRefusal, fromLegacyQueue, headBatch, nextFlushDelayMs, planFinish, project, rebase, sendFailure,
} from './dayLanes';
import { RepositoryWriteError } from './writeErrors';

const day = { userId: 'u1', gymId: 'g1', week: 2, day: 'Monday' };
const plan = { exercises: [{ name: 'Bench', sets: 2, reps: 5, weight_lbs: 185 }] };
const key = (slot) => `u1-2-Monday-0-${slot}`;
const empty = { exerciseLog: {}, completedWorkouts: {}, missedWorkouts: {} };
const logged = (weight) => ({ completed: true, actualWeight: weight });
const set = (id, setIndex, extra = {}) => ({ ...day, id, kind: OP.SET, exerciseIndex: 0, setIndex, entry: logged(185), was: false, ...extra });
const finish = (id, slots, extra = {}) => ({
  ...day, id, kind: OP.FINISH, completionType: 'full', loggedSets: 0, plannedSets: 2, slots, ...extra,
});

describe('project', () => {
  it('lays the waiting operations over the server rows, in order', () => {
    const base = { ...empty, missedWorkouts: { 'u1-2-Monday': { reason: 'travel' } } };
    const view = project(base, [
      { ...day, kind: OP.UNSKIP },
      set('a', 0, { entry: logged(215) }),
      finish('f', {}, { loggedSets: 1 }),
      set('b', 0, { entry: { completed: false } }),
    ]);

    expect(view.exerciseLog[key(0)]).toEqual({ completed: false });
    expect(view.completedWorkouts['u1-2-Monday']).toEqual({ type: 'full', loggedSets: 1, plannedSets: 2 });
    expect(view.missedWorkouts).toEqual({});
    expect(project(view, [{ ...day, kind: OP.REOPEN }]).completedWorkouts).toEqual({});
    expect(project(view, [{ ...day, kind: OP.SKIP, reason: '' }]).missedWorkouts['u1-2-Monday']).toEqual({ reason: null });
    // The server rows themselves are left alone.
    expect(base.exerciseLog).toEqual({});
  });
});

describe('planFinish', () => {
  it('fills only the sets that are not logged, each as a write ahead of the finish', () => {
    const view = { ...empty, exerciseLog: { [key(0)]: logged(215) } };
    const ops = planFinish({ plan, view, fill: true, target: day, group: 'g' });

    expect(ops.map((op) => [op.kind, op.setIndex ?? null])).toEqual([['set', 1], ['finish', null]]);
    expect(ops[0]).toMatchObject({ fill: true, was: false, group: 'g' });
    expect(ops[1]).toMatchObject({ completionType: 'full', loggedSets: 1, plannedSets: 2, slots: { '0:0': true, '0:1': true } });
  });

  it('records a part workout with what is logged, and clears a skip first', () => {
    const view = { ...empty, exerciseLog: { [key(0)]: logged(215) }, missedWorkouts: { 'u1-2-Monday': {} } };
    const ops = planFinish({ plan, view, fill: false, target: day, group: 'g' });

    expect(ops.map((op) => op.kind)).toEqual(['unskip', 'finish']);
    expect(ops[1]).toMatchObject({ completionType: 'partial', loggedSets: 1, slots: { '0:0': true, '0:1': false } });
  });
});

describe('rebase', () => {
  it('drops a full finish, and the skip it was clearing, when a set it counted is refused', () => {
    const behind = [
      { ...day, id: 'u', kind: OP.UNSKIP, group: 'g' },
      finish('f', { '0:0': true, '0:1': true }, { group: 'g' }),
      finish('later', { '0:0': true, '0:1': true }),
    ];
    const { drops } = rebase(set('a', 1), behind);

    expect(drops.map((op) => op.id)).toEqual(['f', 'u', 'later']);
  });

  it('corrects the count of a part finish instead of dropping it', () => {
    const behind = [finish('f', { '0:0': true, '0:1': true }, { completionType: 'partial', loggedSets: 2 })];

    expect(rebase(set('a', 1), behind).updates).toMatchObject([{ id: 'f', loggedSets: 1, slots: { '0:1': false } }]);
  });

  it('drops a part finish that would be left with nothing', () => {
    const behind = [finish('f', { '0:1': true }, { completionType: 'partial', loggedSets: 1 })];

    expect(rebase(set('a', 1), behind).drops).toMatchObject([{ id: 'f' }]);
  });

  it('hands what the set was to the next write for it, which decides from there', () => {
    const behind = [set('b', 1, { was: true }), finish('f', { '0:1': true })];
    const { updates, drops } = rebase(set('a', 1), behind);

    expect(updates).toMatchObject([{ id: 'b', was: false }]);
    expect(drops).toEqual([]);
  });

  it('changes nothing when the set was logged before the refused write', () => {
    const behind = [finish('f', { '0:1': true })];

    expect(rebase(set('a', 1, { was: true }), behind)).toEqual({ updates: [], drops: [] });
  });

  it('drops a finish it cannot recount when what the refused write replaced is not known', () => {
    const behind = [set('b', 1, { was: true }), finish('f', { '0:1': true }, { completionType: 'partial', loggedSets: 2 })];
    expect(rebase(set('a', 1, { was: null }), behind).updates).toMatchObject([{ id: 'b', was: null }]);

    expect(rebase(set('a', 1, { was: null }), behind.slice(1)).drops).toMatchObject([{ id: 'f' }]);
  });

  it('never lets a fill land on a set that turns out to be logged', () => {
    const unlog = set('a', 1, { was: true, entry: { completed: false } });
    const behind = [set('fill', 1, { fill: true }), finish('f', { '0:1': true })];

    expect(rebase(unlog, behind).drops).toMatchObject([{ id: 'fill' }]);
  });

  it('does not finish a day whose skip could not be cleared', () => {
    const behind = [finish('f', {}, { group: 'g' })];

    expect(rebase({ ...day, id: 'u', kind: OP.UNSKIP, group: 'g' }, behind).drops).toMatchObject([{ id: 'f' }]);
  });
});

describe('headBatch', () => {
  it('sends the sets at the head together, but never two writes of one set or past a day change', () => {
    const ids = (ops) => headBatch(ops).map((op) => op.id);

    expect(ids([set('a', 0), set('b', 1), set('c', 0)])).toEqual(['a', 'b']);
    expect(ids([set('a', 0), finish('f', {}), set('b', 1)])).toEqual(['a']);
    expect(ids([finish('f', {}), set('b', 1)])).toEqual(['f']);
  });
});

describe('sendFailure', () => {
  const failure = (kind, status = null) => new RepositoryWriteError('logSet', { kind, status, message: kind });

  it.each([
    ['no reply', failure('network'), true, 'later'],
    ['an offline browser', failure('db', 403), false, 'later'],
    ['a server that is down', failure('db', 503), true, 'later'],
    ['a rate limit', failure('db', 429), true, 'later'],
    ['an expired session', failure('auth', 401), true, 'auth'],
    ['a refusal', failure('db', 403), true, 'refused'],
  ])('reads %s', (_label, error, online, expected) => {
    expect(sendFailure(error, online)).toBe(expected);
  });
});

describe('fromLegacyQueue', () => {
  const entry = (type, payload, createdAt = 10) => ({ type, payload: { ...day, ...payload }, key: `${type}:k`, createdAt, token: `t-${type}` });
  const fill = (setIndex) => ({ exerciseIndex: 0, setIndex, exerciseName: 'Bench', logData: logged(185) });

  it('splits a finish into its filled sets, the skip it cleared and itself', () => {
    const ops = fromLegacyQueue([entry('markComplete', {
      missingSetLogs: [fill(0), fill(1)], clearMissed: true, completionType: 'full', loggedSets: 0, plannedSets: 2,
    })]);

    expect(ops.map((op) => op.kind)).toEqual(['set', 'set', 'unskip', 'finish']);
    expect(ops.every((op) => op.deferred && op.group === ops[0].group)).toBe(true);
    expect(ops[3]).toMatchObject({ slots: { '0:0': true, '0:1': true }, loggedSets: 0, plannedSets: 2 });
    expect(ops.map((op) => op.order)).toEqual([...ops.map((op) => op.order)].sort((a, b) => a - b));
  });

  it('counts the sets queued ahead of a finish as part of its claim', () => {
    const ops = fromLegacyQueue([
      entry('logSet', { exerciseIndex: 0, setIndex: 0, entry: logged(215) }, 10),
      entry('markComplete', { missingSetLogs: [fill(1)], completionType: 'full', loggedSets: 1, plannedSets: 2 }, 20),
    ]);

    expect(ops.at(-1).slots).toEqual({ '0:0': true, '0:1': true });
    expect(rebase(ops[0], ops.slice(1)).drops.map((op) => op.kind)).toEqual(['finish']);
  });

  it('keeps the order of the queue and reads the same entry the same way twice', () => {
    const queue = [
      entry('logSet', { exerciseIndex: 0, setIndex: 0, entry: logged(215) }, 20),
      entry('unmarkComplete', {}, 10),
      entry('logMissed', { reason: 'ill' }, 30),
      entry('clearMissed', {}, 40),
      { type: 'logSet' },
    ];
    const ops = fromLegacyQueue(queue);

    expect(ops.map((op) => op.kind)).toEqual(['set', 'reopen', 'skip', 'unskip']);
    expect(ops[0].order).toBeLessThan(ops[1].order);
    expect(fromLegacyQueue(queue).map((op) => op.id)).toEqual(ops.map((op) => op.id));
    expect(fromLegacyQueue(null)).toEqual([]);
  });
});

describe('describeRefusal', () => {
  it('says the workout is not complete when a refused set took the finish with it', () => {
    const dropped = [finish('f', {})];

    expect(describeRefusal(set('a', 0), { dropped }).message).toBe('Could not save some sets. Check them and try again.');
    expect(describeRefusal(set('a', 0), { dropped, waited: true }).message).toBe('Some sets could not sync, so the workout is not marked complete.');
    expect(describeRefusal(set('a', 0)).message).toBe('Could not save that set. Check your connection and try again.');
    expect(describeRefusal(set('a', 0, { fill: true })).operation).toBe('logSet.onComplete');
  });

  it('calls only sets sets when a write kept for later is refused', () => {
    const skip = { ...day, id: 's', kind: OP.SKIP };

    expect(describeRefusal(set('a', 0), { waited: true }).message).toBe('Some sets could not sync. Check them when you have signal.');
    expect(describeRefusal(skip, { waited: true }).message).toBe('Some changes could not sync. Check them when you have signal.');
  });
});

describe('nextFlushDelayMs', () => {
  it.each([
    [0, 5000], [1, 15000], [2, 30000], [3, 60000], [50, 60000], [-1, 5000], [Number.NaN, 5000], [undefined, 5000],
  ])('attempt %s waits %s ms', (attempt, expected) => {
    expect(nextFlushDelayMs(attempt)).toBe(expected);
  });
});
