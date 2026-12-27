import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '../../test/hookHarness.js';
import ExerciseCard from './ExerciseCard';
import SetRow from './SetRow';
import { useExerciseAccordion } from './useExerciseAccordion';

// The presses themselves: components are called as functions and their handlers driven with fake events.
vi.mock('react', async (importOriginal) => ({ ...(await importOriginal()), ...(await import('../../test/hookHarness.js')).fakeReact }));
vi.mock('../../utils/storage', () => ({ getItem: () => null, setItem: () => {} }));

afterEach(() => { vi.unstubAllGlobals(); });

/** Every element in a tree that matches. */
function find(node, matches, found = []) {
  if (Array.isArray(node)) node.forEach((child) => find(child, matches, found));
  else if (node?.props) {
    if (matches(node)) found.push(node);
    find(node.props.children, matches, found);
  }
  return found;
}
const setRows = (tree) => find(tree, (node) => node.type === SetRow);
const press = (at, y = 500) => ({ at, x: 360, y, keyboard: false });

const card = (index, logs, extra = {}) => ({
  exercise: { name: `Lift ${index}`, sets: 2, reps: '8', muscleGroups: 'Legs', weight_lbs: 90 },
  exerciseIndex: index,
  currentWeek: 1,
  currentDay: 'Monday',
  userMaxes: {},
  isWorkoutComplete: false,
  isSetLogged: (e, s) => logs.has(`${e}-${s}`),
  onLogSet: (e, s, data) => logs.set(`${e}-${s}`, data.actualWeight),
  onAddMax: () => {},
  ...extra,
});

describe('a double tap on the last set of an exercise', () => {
  it('logs nothing on the card that opens under the finger', () => {
    const logs = new Map([['0-0', 90]]);
    const view = renderHook(() => {
      const { admitLogTap } = useExerciseAccordion({ resetKey: 'day' });
      return [ExerciseCard(card(0, logs, { admitLogTap })), ExerciseCard(card(1, logs, { admitLogTap }))];
    });
    const [first, second] = view.result.current;
    setRows(first)[1].props.onLogSet(press(1000));
    for (const after of [100, 200, 450, 700]) setRows(second)[1].props.onLogSet(press(1000 + after));
    expect([...logs.keys()]).toEqual(['0-0', '0-1']);
    setRows(second)[0].props.onLogSet(press(2500));
    expect(logs.has('1-0')).toBe(true);
  });
});

describe('a check pressed while a weight is being typed', () => {
  it('logs the pressed set with the weight that was just saved', () => {
    const logs = new Map();
    const view = renderHook(() => ExerciseCard(card(0, logs)));
    const rows = setRows(view.result.current);
    // What the press does: the editor commits, the card renders again, then the old row's handler runs.
    rows[0].props.onWeightChange(100);
    rows[1].props.onLogSet(press(1000));
    expect(logs.get('0-1')).toBe(100);
  });

  const row = (onLogSet) => renderHook(() => SetRow({
    setIndex: 1, reps: '8', prescribedWeight: 90, weightOverride: null, weightField: { kind: 'weight' }, onLogSet,
  })).result.current;
  const click = { detail: 1, timeStamp: 10, clientX: 360, clientY: 500, stopPropagation: () => {} };
  const editorFocused = (calls) => {
    const field = { closest: (selector) => (selector === '[data-set-editor]' ? {} : null), blur: () => calls.push('saved') };
    vi.stubGlobal('document', { activeElement: field });
  };

  it('keeps the press from blurring the editor, which would move the row from under it', () => {
    const preventDefault = vi.fn();
    editorFocused([]);
    row(() => {}).props.onMouseDown({ preventDefault });
    expect(preventDefault).toHaveBeenCalled();
    preventDefault.mockClear();
    vi.stubGlobal('document', { activeElement: { closest: () => null } });
    row(() => {}).props.onMouseDown({ preventDefault });
    expect(preventDefault).not.toHaveBeenCalled();
  });

  it.each([
    ['its check', (tree) => find(tree, (node) => node.props['aria-label'] === 'Log set 2')[0]],
    ['the row', (tree) => tree],
  ])('saves first, then logs, on %s', (_, target) => {
    const calls = [];
    editorFocused(calls);
    target(row(() => calls.push('logged'))).props.onClick(click);
    expect(calls).toEqual(['saved', 'logged']);
  });
});

describe('keyboard focus on the accordion', () => {
  const setup = () => {
    const focused = [];
    const view = renderHook(({ currentIndex }) => useExerciseAccordion({ resetKey: 'day', currentIndex }), { currentIndex: 0 });
    for (const index of [0, 1]) view.result.current.nodeRef(index)({ querySelector: () => ({ focus: () => focused.push(index) }) });
    return { view, focused };
  };

  it('returns to the header after a keyboard toggle, and leaves a tap alone', () => {
    const { view, focused } = setup();
    view.result.current.toggle(1, false, { detail: 1 });
    expect(focused).toEqual([]);
    view.result.current.toggle(1, true, { detail: 0 });
    expect(focused).toEqual([1]);
  });

  it('moves to the next exercise after its last set from the keyboard', () => {
    const { view, focused } = setup();
    view.result.current.admitLogTap({ setKey: 'a', index: 0, at: 1, x: null, y: null, keyboard: true, closesCard: true });
    view.rerender({ currentIndex: 1 });
    expect(focused).toEqual([1]);
  });
});
