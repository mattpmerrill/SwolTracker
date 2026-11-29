import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook } from '../test/hookHarness.js';

vi.mock('react', async () => (await import('../test/hookHarness.js')).fakeReact);

const mocks = vi.hoisted(() => ({
  db: { getProgramReviewData: vi.fn(), markProgramCycleReviewed: vi.fn() },
  logError: vi.fn(),
}));

vi.mock('../lib/supabase', () => ({ db: mocks.db }));
vi.mock('../lib/errorService', () => ({
  logError: mocks.logError,
  ErrorCategory: { DATABASE: 'database' },
  ErrorSeverity: { WARNING: 'warning' },
}));

import { useProgramReviewData } from './useProgramReviewData';

const flush = () => new Promise((resolve) => { setTimeout(resolve, 0); });
const cycle = (overrides = {}) => ({
  id: 'c1', gymId: 'g1', name: 'Strength Base', goal: null, startWeek: 5, weekCount: 4,
  source: 'app', createdBy: null, createdAt: null, reviewedAt: null, ...overrides,
});
const emptyData = { weeks: [], maxes: {}, maxRows: [], baselineMaxRows: [], blockScores: [], truncated: false };
const workoutProgram = {};
const base = () => ({
  cycle: cycle(),
  userId: 'u1',
  gymId: 'g1',
  workoutProgram,
  programStartDate: '2026-10-05',
  actualCurrentWeek: 8,
  isOwner: true,
  programCycles: [cycle(), cycle({ id: 'c0', name: 'Older', startWeek: 1 })],
  applyProgramCycles: vi.fn(),
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.db.getProgramReviewData.mockResolvedValue(emptyData);
  mocks.db.markProgramCycleReviewed.mockImplementation(async (id) => cycle({ id, reviewedAt: '2026-11-28T10:00:00+00:00' }));
});

describe('useProgramReviewData: the read', () => {
  it('reads once, for the program\'s weeks and dates, and goes from loading to ready', async () => {
    const view = renderHook((props) => useProgramReviewData(props), base());
    expect(view.result.current.status).toBe('loading');
    expect(view.result.current.review).toBeNull();
    expect(view.result.current.header.programName).toBe('Strength Base'); // the header never waits for data
    await flush();

    expect(mocks.db.getProgramReviewData).toHaveBeenCalledTimes(1);
    const [userId, gymId, range] = mocks.db.getProgramReviewData.mock.calls[0];
    expect([userId, gymId, range.fromWeek, range.toWeek]).toEqual(['u1', 'g1', 5, 8]);
    expect(new Date(range.fromDate).getDay()).toBe(1);
    expect(new Date(range.toDate).getDay()).toBe(0);
    expect(view.result.current.status).toBe('ready');
    // Week 8 is the program's final week: still running, so the wording is "so far".
    expect(view.result.current.review.headline).toBe('No workouts are planned in this program yet');
  });

  it('does not read again when the program object is replaced (marking it reviewed does that)', async () => {
    const props = base();
    const view = renderHook((p) => useProgramReviewData(p), props);
    await flush();
    view.rerender({ ...props, cycle: cycle({ reviewedAt: '2026-11-28T10:00:00+00:00' }) });
    await flush();
    expect(mocks.db.getProgramReviewData).toHaveBeenCalledTimes(1);
    expect(view.result.current.status).toBe('ready');
  });

  it('covers only the weeks so far for a running program', async () => {
    renderHook((props) => useProgramReviewData(props), { ...base(), actualCurrentWeek: 6 });
    await flush();
    expect(mocks.db.getProgramReviewData.mock.calls[0][2]).toMatchObject({ fromWeek: 5, toWeek: 6 });
  });

  it('shows an error, logs it, and reads again on retry', async () => {
    mocks.db.getProgramReviewData.mockResolvedValueOnce(null);
    const view = renderHook((props) => useProgramReviewData(props), base());
    await flush();
    expect(view.result.current.status).toBe('error');
    expect(mocks.logError).toHaveBeenCalledTimes(1);
    expect(mocks.logError.mock.calls[0][1]).toMatchObject({ operation: 'getProgramReviewData', severity: 'warning' });

    view.result.current.retry();
    expect(view.result.current.status).toBe('loading');
    await flush();
    expect(mocks.db.getProgramReviewData).toHaveBeenCalledTimes(2);
    expect(view.result.current.status).toBe('ready');
  });

  it('treats a rejected read as an error too', async () => {
    mocks.db.getProgramReviewData.mockRejectedValueOnce(new Error('network'));
    const view = renderHook((props) => useProgramReviewData(props), base());
    await flush();
    expect(view.result.current.status).toBe('error');
    expect(mocks.logError.mock.calls[0][1].originalError.message).toBe('network');
  });

  it('does not read without a user or a gym, and says it could not', async () => {
    const view = renderHook((props) => useProgramReviewData(props), { ...base(), gymId: null });
    await flush();
    expect(mocks.db.getProgramReviewData).not.toHaveBeenCalled();
    expect(view.result.current.status).toBe('error');
  });

  it('ignores a read that comes back after the sheet closed', async () => {
    let resolve;
    mocks.db.getProgramReviewData.mockImplementationOnce(() => new Promise((r) => { resolve = r; }));
    const props = base();
    const view = renderHook((p) => useProgramReviewData(p), props);
    view.unmount();
    resolve(emptyData);
    await flush();
    expect(props.applyProgramCycles).not.toHaveBeenCalled();
    expect(view.result.current.status).toBe('loading');
  });
});

describe('useProgramReviewData: marking the program reviewed', () => {
  it('marks it once the review has loaded, for the owner of a program in its final week, and updates the cycles', async () => {
    const props = base();
    const view = renderHook((p) => useProgramReviewData(p), props);
    expect(mocks.db.markProgramCycleReviewed).not.toHaveBeenCalled(); // not before the review is on screen
    await flush();

    expect(mocks.db.markProgramCycleReviewed).toHaveBeenCalledTimes(1);
    expect(mocks.db.markProgramCycleReviewed).toHaveBeenCalledWith('c1');
    const applied = props.applyProgramCycles.mock.calls[0][0];
    expect(applied.map((c) => [c.id, Boolean(c.reviewedAt)])).toEqual([['c1', true], ['c0', false]]);

    // The screen re-renders with the updated program; it must not be marked again.
    view.rerender({ ...props, cycle: applied[0], programCycles: applied });
    await flush();
    expect(mocks.db.markProgramCycleReviewed).toHaveBeenCalledTimes(1);
  });

  it('marks only once per sheet even if the inputs change while it is open', async () => {
    const props = base();
    const view = renderHook((p) => useProgramReviewData(p), props);
    await flush();
    view.rerender({ ...props, actualCurrentWeek: 9 });
    await flush();
    expect(mocks.db.markProgramCycleReviewed).toHaveBeenCalledTimes(1);
  });

  it('a failed mark is logged and does not touch the review or the cycles', async () => {
    mocks.db.markProgramCycleReviewed.mockRejectedValueOnce(Object.assign(new Error('RLS'), { kind: 'forbidden' }));
    const props = base();
    const view = renderHook((p) => useProgramReviewData(p), props);
    await flush();

    expect(view.result.current.status).toBe('ready');
    expect(view.result.current.review).not.toBeNull();
    expect(props.applyProgramCycles).not.toHaveBeenCalled();
    const logged = mocks.logError.mock.calls.map(([, payload]) => payload.operation);
    expect(logged).toEqual(['markProgramCycleReviewed']);
  });

  it('never marks for a member, before the final week, when already reviewed, or after a failed read', async () => {
    const attempt = async (overrides, readResult = emptyData) => {
      mocks.db.getProgramReviewData.mockResolvedValueOnce(readResult);
      renderHook((p) => useProgramReviewData(p), { ...base(), ...overrides });
      await flush();
    };
    await attempt({ isOwner: false });
    await attempt({ actualCurrentWeek: 7 });
    await attempt({ cycle: cycle({ reviewedAt: '2026-11-27T10:00:00+00:00' }) });
    await attempt({}, null);
    expect(mocks.db.markProgramCycleReviewed).not.toHaveBeenCalled();
  });

  it('marks a program that ended weeks ago the first time it is reviewed', async () => {
    renderHook((p) => useProgramReviewData(p), { ...base(), actualCurrentWeek: 14 });
    await flush();
    expect(mocks.db.markProgramCycleReviewed).toHaveBeenCalledWith('c1');
  });
});
