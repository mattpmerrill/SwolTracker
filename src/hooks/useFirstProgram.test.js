import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '../test/hookHarness.js';

vi.mock('react', async () => (await import('../test/hookHarness.js')).fakeReact);

const mocks = vi.hoisted(() => ({
  db: { hasProgramWeeks: vi.fn() },
  reloadProgram: vi.fn(),
}));
vi.mock('../lib/supabase', () => ({ db: mocks.db }));
vi.mock('../lib/reloadProgram', () => ({ reloadProgram: mocks.reloadProgram }));

import { useFirstProgram } from './useFirstProgram';
import { dismissalKey } from '../lib/firstProgram';

const OWNER_BUNDLE = { gymId: 'g1', gymRole: 'owner', groupRole: 'independent', groupRoleKnown: true, hasProgramWeeks: false };
const storage = new Map();

function mount(overrides = {}) {
  const props = {
    userId: 'u1',
    bundle: OWNER_BUNDLE,
    workoutProgram: {},
    actualCurrentWeek: 7,
    programGymId: 'g1',
    source: null,
    openBuilder: vi.fn(),
    setWorkoutProgram: vi.fn(),
    applyProgramCycles: vi.fn(),
    ...overrides,
  };
  const view = renderHook(() => useFirstProgram(props));
  return { view, props };
}

beforeEach(() => {
  vi.useFakeTimers();
  storage.clear();
  vi.stubGlobal('localStorage', {
    getItem: (key) => (storage.has(key) ? storage.get(key) : null),
    setItem: (key, value) => { storage.set(key, String(value)); },
  });
  mocks.db.hasProgramWeeks.mockReset();
  mocks.reloadProgram.mockReset().mockResolvedValue(true);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('useFirstProgram: who is shown the screen', () => {
  it('an onboarded owner with no program week is', () => {
    expect(mount().view.result.current.show).toBe(true);
  });

  it('nobody with a program, in the bundle or in memory', () => {
    expect(mount({ bundle: { ...OWNER_BUNDLE, hasProgramWeeks: true } }).view.result.current.show).toBe(false);
    expect(mount({ workoutProgram: { 7: {} } }).view.result.current.show).toBe(false);
  });

  it('nobody whose program list could not be loaded', () => {
    expect(mount({ bundle: { ...OWNER_BUNDLE, hasProgramWeeks: null } }).view.result.current.show).toBe(false);
  });

  it('never a group member, who follows the leader\'s program', () => {
    expect(mount({ bundle: { ...OWNER_BUNDLE, groupRole: 'member' } }).view.result.current.show).toBe(false);
  });

  it('nobody whose group role could not be read: they may follow a leader\'s program', () => {
    expect(mount({ bundle: { ...OWNER_BUNDLE, groupRoleKnown: false } }).view.result.current.show).toBe(false);
    expect(mount({ bundle: { ...OWNER_BUNDLE, groupRoleKnown: undefined } }).view.result.current.show).toBe(false);
  });

  it('not someone who is no owner of their gym, or has none', () => {
    expect(mount({ bundle: { ...OWNER_BUNDLE, gymRole: 'member' } }).view.result.current.show).toBe(false);
    expect(mount({ bundle: { ...OWNER_BUNDLE, gymId: null, gymRole: null } }).view.result.current.show).toBe(false);
  });
});

describe('useFirstProgram: later', () => {
  it('"I\'ll do this later" hides the screen and is remembered for this user on this device', () => {
    const { view } = mount();
    view.result.current.dismiss();
    expect(view.result.current.show).toBe(false);
    expect(storage.get(dismissalKey('u1'))).toBe('1');
    expect(mount().view.result.current.show).toBe(false);
    expect(mount({ userId: 'u2' }).view.result.current.show).toBe(true);
  });
});

describe('useFirstProgram: write it now', () => {
  it('opens the builder on the current week for 4 weeks as a first program', () => {
    const { view, props } = mount();
    const opener = { id: 'button' };
    view.result.current.writeNow(opener);
    expect(props.openBuilder).toHaveBeenCalledWith(7, { weekCount: 4, firstProgram: true, opener });
  });

  it('opens the builder by itself, once, for someone who just filled in the form', () => {
    const { view, props } = mount({ source: 'manual' });
    expect(props.openBuilder).toHaveBeenCalledTimes(1);
    expect(props.openBuilder).toHaveBeenCalledWith(7, { weekCount: 4, firstProgram: true, opener: null });
    view.rerender();
    expect(props.openBuilder).toHaveBeenCalledTimes(1);
  });

  it('does not open it by itself for an agent finish, a returning stranded account, or someone who needs nothing', () => {
    expect(mount({ source: 'agent' }).props.openBuilder).not.toHaveBeenCalled();
    expect(mount({ source: null }).props.openBuilder).not.toHaveBeenCalled();
    expect(mount({ source: 'manual', bundle: { ...OWNER_BUNDLE, hasProgramWeeks: true } }).props.openBuilder).not.toHaveBeenCalled();
  });
});

describe('useFirstProgram: my agent is writing it', () => {
  it('puts the agent first for an agent finish and the builder first otherwise', () => {
    expect(mount({ source: 'agent' }).view.result.current.choices).toEqual(['agent', 'write']);
    expect(mount().view.result.current.choices).toEqual(['write', 'agent']);
  });

  it('does not look for a program before the waiting view is open', async () => {
    mount();
    await vi.advanceTimersByTimeAsync(60000);
    expect(mocks.db.hasProgramWeeks).not.toHaveBeenCalled();
  });

  it('looks at once when the waiting view opens, not 20 seconds later', async () => {
    mocks.db.hasProgramWeeks.mockResolvedValue(false);
    const { view } = mount({ source: 'agent' });
    view.result.current.waitForAgent();
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.db.hasProgramWeeks).toHaveBeenCalledTimes(1);
    expect(mocks.db.hasProgramWeeks).toHaveBeenCalledWith('g1');
  });

  it('looks every 20 seconds, re-reads the program when one appears, and leaves by itself', async () => {
    mocks.db.hasProgramWeeks.mockResolvedValueOnce(false).mockResolvedValueOnce(false).mockResolvedValue(true);
    const { view, props } = mount({ source: 'agent' });
    view.result.current.waitForAgent();
    expect(view.result.current.view).toBe('waiting');
    expect(view.result.current.show).toBe(true);

    await vi.advanceTimersByTimeAsync(20000);
    expect(mocks.db.hasProgramWeeks).toHaveBeenCalledTimes(2);
    expect(mocks.db.hasProgramWeeks).toHaveBeenCalledWith('g1');
    expect(mocks.reloadProgram).not.toHaveBeenCalled();
    expect(view.result.current.show).toBe(true);

    await vi.advanceTimersByTimeAsync(20000);
    expect(mocks.reloadProgram).toHaveBeenCalledWith({ programGymId: 'g1', setWorkoutProgram: props.setWorkoutProgram, applyProgramCycles: props.applyProgramCycles });
    expect(view.result.current.show).toBe(false);

    await vi.advanceTimersByTimeAsync(60000);
    expect(mocks.db.hasProgramWeeks).toHaveBeenCalledTimes(3);
  });

  it('says so when a look failed, and keeps looking', async () => {
    mocks.db.hasProgramWeeks.mockResolvedValueOnce(null).mockResolvedValue(false);
    const { view } = mount();
    view.result.current.waitForAgent();
    await vi.advanceTimersByTimeAsync(0);
    expect(view.result.current.failed).toBe(true);
    await vi.advanceTimersByTimeAsync(20000);
    expect(view.result.current.failed).toBe(false);
  });

  it('"Check now" looks at once, and going back to the choices stops the looking', async () => {
    mocks.db.hasProgramWeeks.mockResolvedValue(false);
    const { view } = mount();
    view.result.current.waitForAgent();
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.db.hasProgramWeeks).toHaveBeenCalledTimes(1);
    view.result.current.checkNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.db.hasProgramWeeks).toHaveBeenCalledTimes(2);
    view.result.current.backToChoices();
    await vi.advanceTimersByTimeAsync(60000);
    expect(mocks.db.hasProgramWeeks).toHaveBeenCalledTimes(2);
  });

  it('a program that appears while the answer is a read of a member\'s leader gym uses the program gym it was given', async () => {
    mocks.db.hasProgramWeeks.mockResolvedValue(true);
    const { view } = mount({ programGymId: 'g-other' });
    view.result.current.waitForAgent();
    await vi.advanceTimersByTimeAsync(20000);
    expect(mocks.db.hasProgramWeeks).toHaveBeenCalledWith('g-other');
  });
});
