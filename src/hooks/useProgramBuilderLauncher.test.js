import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '../test/hookHarness.js';

vi.mock('react', async () => (await import('../test/hookHarness.js')).fakeReact);

import { useProgramBuilderLauncher } from './useProgramBuilderLauncher';

// There is no DOM here: a button is anything with focus() and isConnected.
const button = (connected = true) => ({ isConnected: connected, focus: vi.fn() });
const withDocument = (activeElement) => {
  const body = {};
  vi.stubGlobal('document', { activeElement: activeElement ?? body, body });
  return body;
};

afterEach(() => vi.unstubAllGlobals());

describe('useProgramBuilderLauncher', () => {
  it('is closed at first, and open() sets the entry with the first week and the options', () => {
    withDocument();
    const view = renderHook(() => useProgramBuilderLauncher());
    expect(view.result.current.entry).toBeNull();
    const review = { programName: 'P' };
    view.result.current.open(12, { weekCount: 1, notes: 'sore knee', cycle: { id: 'c1' }, review });
    expect(view.result.current.entry).toEqual({ startWeek: 12, weekCount: 1, notes: 'sore knee', cycle: { id: 'c1' }, review });
  });

  it('keeps the opener out of the entry', () => {
    withDocument();
    const view = renderHook(() => useProgramBuilderLauncher());
    view.result.current.open(9, { opener: button() });
    expect(view.result.current.entry).toEqual({ startWeek: 9 });
  });

  it('gives focus back to the element it was given, when it is still on the page', () => {
    withDocument();
    const view = renderHook(() => useProgramBuilderLauncher());
    const opener = button();
    view.result.current.open(9, { opener });
    view.result.current.close();
    expect(view.result.current.entry).toBeNull();
    expect(opener.focus).toHaveBeenCalledTimes(1);
  });

  it('falls back to what had focus when it opened (a Settings button, a week-end card)', () => {
    const active = button();
    withDocument(active);
    const view = renderHook(() => useProgramBuilderLauncher());
    view.result.current.open(9);
    view.result.current.close();
    expect(active.focus).toHaveBeenCalledTimes(1);
  });

  it('does not focus the page body, nor an opener that is gone', () => {
    withDocument();
    const view = renderHook(() => useProgramBuilderLauncher());
    view.result.current.open(9); // nothing had focus: the body
    view.result.current.close();
    const gone = button(false);
    view.result.current.open(9, { opener: gone });
    view.result.current.close();
    expect(gone.focus).not.toHaveBeenCalled();
  });

  it('forgets the opener once closed, so a later close does not focus it again', () => {
    withDocument();
    const view = renderHook(() => useProgramBuilderLauncher());
    const opener = button();
    view.result.current.open(9, { opener });
    view.result.current.close();
    view.result.current.close();
    expect(opener.focus).toHaveBeenCalledTimes(1);
  });
});
