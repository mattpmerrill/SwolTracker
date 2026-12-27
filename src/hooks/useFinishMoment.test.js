import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '../test/hookHarness.js';

vi.mock('react', async () => (await import('../test/hookHarness.js')).fakeReact);
vi.mock('../lib/celebrate', () => ({ celebrateWorkout: vi.fn() }));

import { celebrateWorkout } from '../lib/celebrate';
import { useFinishMoment } from './useFinishMoment';

/** A save the test lets through when it wants to. */
function slowSave() {
  let land;
  const saved = new Promise((resolve) => { land = resolve; });
  return { toggle: vi.fn(() => saved), land };
}
const show = (day, toggle) => renderHook((props) => useFinishMoment(props.day, props.toggle), { day, toggle });

beforeEach(() => vi.clearAllMocks());

describe('useFinishMoment', () => {
  it('cheers when the save of a full workout lands, not before', async () => {
    const { toggle, land } = slowSave();
    const view = show('4-Monday', toggle);
    const done = view.result.current.finish(true);
    expect(view.result.current.justFinished).toBe(true);
    expect(celebrateWorkout).not.toHaveBeenCalled();
    land(true);
    await done;
    expect(celebrateWorkout).toHaveBeenCalledTimes(1);
  });

  it('does not cheer a partial or refused finish', async () => {
    const view = show('4-Monday', vi.fn(async () => false));
    await view.result.current.finish(false);
    expect(celebrateWorkout).not.toHaveBeenCalled();
  });

  it('forgets the finish when the day changes, so coming back does not replay it', async () => {
    const toggle = vi.fn(async () => true);
    const view = show('4-Monday', toggle);
    await view.result.current.finish(true);
    view.rerender({ day: '4-Tuesday', toggle });
    expect(view.result.current.justFinished).toBe(false);
    view.rerender({ day: '4-Monday', toggle });
    expect(view.result.current.justFinished).toBe(false);
  });

  it('is not passed on to the next day, not even for its first render', async () => {
    const toggle = vi.fn(async () => true);
    const seen = [];
    const view = renderHook((props) => {
      const moment = useFinishMoment(props.day, toggle);
      seen.push([props.day, moment.justFinished]);
      return moment;
    }, { day: '4-Thursday' });
    await view.result.current.finish(true);
    expect(seen.at(-1)).toEqual(['4-Thursday', true]);
    view.rerender({ day: '4-Monday' });
    expect(seen.filter(([day]) => day === '4-Monday').map(([, justFinished]) => justFinished)).not.toContain(true);
  });

  it.each([
    ['another day is open', (view, toggle) => view.rerender({ day: '4-Tuesday', toggle })],
    ['the workout was reopened', (view) => { view.result.current.reopen(); }],
    ['the screen is gone', (view) => view.unmount()],
  ])('does not cheer a late save when %s', async (_, leave) => {
    const { toggle, land } = slowSave();
    const view = show('4-Monday', toggle);
    const done = view.result.current.finish(true);
    leave(view, toggle);
    land(true);
    await done;
    expect(celebrateWorkout).not.toHaveBeenCalled();
  });
});
