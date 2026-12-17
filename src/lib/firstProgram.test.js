import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FIRST_PROGRAM_NEED,
  PROGRAM_WATCH_INTERVAL_MS,
  dismissalKey,
  firstProgramEntry,
  firstProgramChoices,
  onboardedViaFor,
  rememberOnboardedVia,
  readDismissal,
  resolveFirstProgramNeed,
  watchForProgram,
  writeDismissal,
} from './firstProgram';

const { YES, NO, UNKNOWN } = FIRST_PROGRAM_NEED;
const base = { onboarded: true, ownsGym: true, groupRole: 'independent', groupRoleKnown: true, hasProgramWeeks: false, dismissed: false };

describe('resolveFirstProgramNeed', () => {
  it('needs a first program: onboarded, owns the gym, no program week, not dismissed', () => {
    expect(resolveFirstProgramNeed(base)).toBe(YES);
    expect(resolveFirstProgramNeed({ ...base, groupRole: 'leader' })).toBe(YES);
  });

  it('does not once any program week exists', () => {
    expect(resolveFirstProgramNeed({ ...base, hasProgramWeeks: true })).toBe(NO);
  });

  it('a group member counts as having a program, whatever the weeks say', () => {
    expect(resolveFirstProgramNeed({ ...base, groupRole: 'member' })).toBe(NO);
    expect(resolveFirstProgramNeed({ ...base, groupRole: 'member', hasProgramWeeks: null })).toBe(NO);
  });

  it('is not asked of someone who has not finished onboarding or has no gym of their own', () => {
    expect(resolveFirstProgramNeed({ ...base, onboarded: false })).toBe(NO);
    expect(resolveFirstProgramNeed({ ...base, ownsGym: false })).toBe(NO);
  });

  it('is a prompt, not a wall: a dismissal ends it', () => {
    expect(resolveFirstProgramNeed({ ...base, dismissed: true })).toBe(NO);
  });

  it('is unknown, and shows nothing, when the program list could not be loaded', () => {
    expect(resolveFirstProgramNeed({ ...base, hasProgramWeeks: null })).toBe(UNKNOWN);
    expect(resolveFirstProgramNeed({ ...base, hasProgramWeeks: undefined })).toBe(UNKNOWN);
  });
});

function fakeStorage(initial = {}) {
  const data = { ...initial };
  return { data, getItem: (key) => (key in data ? data[key] : null), setItem: (key, value) => { data[key] = String(value); } };
}

describe('resolveFirstProgramNeed: a group role that could not be read', () => {
  it('is unknown, whatever the gym says, when the role read failed', () => {
    expect(resolveFirstProgramNeed({ ...base, groupRoleKnown: false })).toBe(UNKNOWN);
    expect(resolveFirstProgramNeed({ ...base, groupRoleKnown: false, hasProgramWeeks: false, dismissed: false })).toBe(UNKNOWN);
    expect(resolveFirstProgramNeed({ ...base, groupRoleKnown: false, hasProgramWeeks: true })).toBe(UNKNOWN);
  });

  it('a role read that did not say it worked is not known', () => {
    const { groupRoleKnown, ...withoutFlag } = base;
    expect(groupRoleKnown).toBe(true);
    expect(resolveFirstProgramNeed(withoutFlag)).toBe(UNKNOWN);
  });

  it('someone who is not onboarded or owns no gym is still a plain no', () => {
    expect(resolveFirstProgramNeed({ ...base, groupRoleKnown: false, onboarded: false })).toBe(NO);
    expect(resolveFirstProgramNeed({ ...base, groupRoleKnown: false, ownsGym: false })).toBe(NO);
  });
});

describe('dismissal on this device', () => {
  it('is remembered per user id', () => {
    const storage = fakeStorage();
    expect(readDismissal(storage, 'u1')).toBe(false);
    writeDismissal(storage, 'u1');
    expect(readDismissal(storage, 'u1')).toBe(true);
    expect(readDismissal(storage, 'u2')).toBe(false);
    expect(dismissalKey('u1')).not.toBe(dismissalKey('u2'));
  });

  it('never throws when storage is blocked, and then simply does not remember', () => {
    const blocked = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } };
    expect(readDismissal(blocked, 'u1')).toBe(false);
    expect(() => writeDismissal(blocked, 'u1')).not.toThrow();
    expect(readDismissal(null, 'u1')).toBe(false);
    expect(() => writeDismissal(null, 'u1')).not.toThrow();
    expect(readDismissal(fakeStorage(), '')).toBe(false);
  });
});

describe('firstProgramEntry and the choices', () => {
  it('opens the builder on the current week for 4 weeks, marked as a first program', () => {
    expect(firstProgramEntry(6)).toEqual({ startWeek: 6, weekCount: 4, firstProgram: true });
  });

  it('puts the agent first only for someone who just finished the agent onboarding', () => {
    expect(firstProgramChoices('agent')).toEqual(['agent', 'write']);
    expect(firstProgramChoices('manual')).toEqual(['write', 'agent']);
    expect(firstProgramChoices(null)).toEqual(['write', 'agent']);
  });
});

describe('how the person finished onboarding', () => {
  it('is remembered for the user who finished, as agent or manual', () => {
    expect(onboardedViaFor(rememberOnboardedVia('u1', 'agent'), 'u1')).toBe('agent');
    expect(onboardedViaFor(rememberOnboardedVia('u1', 'manual'), 'u1')).toBe('manual');
  });

  it('is not carried to another user on the same tab', () => {
    expect(onboardedViaFor(rememberOnboardedVia('u1', 'manual'), 'u2')).toBeNull();
    expect(onboardedViaFor(null, 'u1')).toBeNull();
  });

  it('ignores anything that is not a way of finishing (a click event, nothing, a signed-out call)', () => {
    expect(rememberOnboardedVia('u1', { type: 'click' })).toBeNull();
    expect(rememberOnboardedVia('u1', undefined)).toBeNull();
    expect(rememberOnboardedVia(null, 'agent')).toBeNull();
  });
});

describe('watchForProgram', () => {
  let doc;
  let win;
  const target = () => {
    const listeners = {};
    return {
      listeners,
      addEventListener: (name, fn) => { (listeners[name] ||= new Set()).add(fn); },
      removeEventListener: (name, fn) => { listeners[name]?.delete(fn); },
      fire: (name) => [...(listeners[name] ?? [])].forEach((fn) => fn()),
    };
  };
  beforeEach(() => {
    vi.useFakeTimers();
    doc = { ...target(), visibilityState: 'visible' };
    win = target();
  });
  afterEach(() => vi.useRealTimers());

  const settle = () => vi.advanceTimersByTimeAsync(0);

  it('looks once at once when it opens, then every 20 seconds while open, and stops when told to', async () => {
    const check = vi.fn().mockResolvedValue(false);
    const { stop } = watchForProgram({ check, onFound: vi.fn(), doc, win });
    expect(PROGRAM_WATCH_INTERVAL_MS).toBe(20000);
    expect(check).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(19999);
    expect(check).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(check).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(40000);
    expect(check).toHaveBeenCalledTimes(4);
    stop();
    await vi.advanceTimersByTimeAsync(60000);
    expect(check).toHaveBeenCalledTimes(4);
    expect(doc.listeners.visibilitychange.size).toBe(0);
    expect(win.listeners.focus.size).toBe(0);
  });

  it('checks when the tab becomes visible, and when the window gets focus, not when it is hidden', async () => {
    const check = vi.fn().mockResolvedValue(false);
    watchForProgram({ check, onFound: vi.fn(), doc, win });
    await settle();
    expect(check).toHaveBeenCalledTimes(1);
    doc.visibilityState = 'hidden';
    doc.fire('visibilitychange');
    await settle();
    expect(check).toHaveBeenCalledTimes(1);
    doc.visibilityState = 'visible';
    doc.fire('visibilitychange');
    await settle();
    expect(check).toHaveBeenCalledTimes(2);
    win.fire('focus');
    await settle();
    expect(check).toHaveBeenCalledTimes(3);
  });

  it('does not look on the 20-second beat while the tab is hidden, and looks as soon as it is back', async () => {
    const check = vi.fn().mockResolvedValue(false);
    watchForProgram({ check, onFound: vi.fn(), doc, win });
    await settle();
    expect(check).toHaveBeenCalledTimes(1);
    doc.visibilityState = 'hidden';
    doc.fire('visibilitychange');
    await vi.advanceTimersByTimeAsync(120000);
    expect(check).toHaveBeenCalledTimes(1);
    doc.visibilityState = 'visible';
    doc.fire('visibilitychange');
    await settle();
    expect(check).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(20000);
    expect(check).toHaveBeenCalledTimes(3);
  });

  it('reports the program once, and stops watching', async () => {
    const check = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(false).mockResolvedValueOnce(true).mockResolvedValue(true);
    const onFound = vi.fn();
    watchForProgram({ check, onFound, doc, win });
    await vi.advanceTimersByTimeAsync(20000);
    expect(onFound).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(20000);
    expect(onFound).toHaveBeenCalledTimes(1);
    win.fire('focus');
    await vi.advanceTimersByTimeAsync(60000);
    expect(onFound).toHaveBeenCalledTimes(1);
    expect(check).toHaveBeenCalledTimes(3);
  });

  it('keeps watching after a check that failed, and says so', async () => {
    const check = vi.fn().mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('network')).mockResolvedValue(false);
    const onStatus = vi.fn();
    watchForProgram({ check, onFound: vi.fn(), onStatus, doc, win });
    await settle();
    expect(onStatus).toHaveBeenLastCalledWith({ checking: false, failed: true });
    await vi.advanceTimersByTimeAsync(20000);
    expect(onStatus).toHaveBeenLastCalledWith({ checking: false, failed: true });
    await vi.advanceTimersByTimeAsync(20000);
    expect(onStatus).toHaveBeenLastCalledWith({ checking: false, failed: false });
    expect(check).toHaveBeenCalledTimes(3);
  });

  it('does not start a second check while one is still running', async () => {
    let finish;
    const check = vi.fn(() => new Promise((resolve) => { finish = resolve; }));
    watchForProgram({ check, onFound: vi.fn(), doc, win });
    await vi.advanceTimersByTimeAsync(20000);
    win.fire('focus');
    await vi.advanceTimersByTimeAsync(20000);
    expect(check).toHaveBeenCalledTimes(1);
    finish(false);
    await settle();
  });

  it('does not report after it was stopped while a check was running', async () => {
    let finish;
    const check = vi.fn(() => new Promise((resolve) => { finish = resolve; }));
    const onFound = vi.fn();
    const { stop } = watchForProgram({ check, onFound, doc, win });
    await vi.advanceTimersByTimeAsync(20000);
    stop();
    finish(true);
    await settle();
    expect(onFound).not.toHaveBeenCalled();
  });

  it('checkNow runs a check on demand', async () => {
    const check = vi.fn().mockResolvedValue(false);
    const watcher = watchForProgram({ check, onFound: vi.fn(), doc, win });
    await settle();
    expect(check).toHaveBeenCalledTimes(1);
    watcher.checkNow();
    await settle();
    expect(check).toHaveBeenCalledTimes(2);
  });
});
