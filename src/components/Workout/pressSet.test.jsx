import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '../../test/hookHarness.js';
import ExerciseCard from './ExerciseCard';
import SessionFinish from './SessionFinish';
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

describe('going from one open editor to another', () => {
  // The card and its rows rendered together, with a focused field whose blur is the open input's.
  const session = (prescribed = 100) => {
    const logs = new Map();
    const saved = [];
    const props = card(0, logs, {
      exercise: { name: 'Lift', sets: 3, reps: '8', muscleGroups: 'Legs', weight_lbs: prescribed },
      onLogSet: (e, s, data) => logs.set(`${e}-${s}`, `${data.actualWeight}x${data.actualReps}`),
    });
    const view = renderHook(() => setRows(ExerciseCard(props)).map((row) => SetRow({
      ...row.props,
      onWeightChange: (next) => { saved.push(['weight', next]); row.props.onWeightChange(next); },
      onRepsChange: (next) => { saved.push(['reps', next]); row.props.onRepsChange(next); },
    })));
    const inRow = (i, matches) => find(view.result.current[i], matches)[0];
    const input = (i) => inRow(i, (node) => node.type === 'input');
    const event = { stopPropagation: () => {}, preventDefault: () => {}, detail: 1, clientX: 360, clientY: 500 };
    const openRows = () => [0, 1, 2].filter(input);
    vi.stubGlobal('document', {
      get activeElement() {
        const [open] = openRows();
        return open === undefined ? null : { closest: () => ({}), blur: () => input(open).props.onBlur() };
      },
    });
    return {
      logs,
      saved,
      openRows,
      value: (i) => input(i).props.value,
      type: (i, text) => input(i).props.onChange({ target: { value: text } }),
      open: (i, field) => inRow(i, (node) => node.props.title?.startsWith(field === 'reps' ? 'Tap to log actual' : 'Tap to adjust')).props.onClick(event),
      close: (i) => input(i).props.onBlur(),
      log: (i) => inRow(i, (node) => node.props['aria-label'] === `Log set ${i + 1}`).props.onClick({ ...event, timeStamp: 5000 + i * 1000 }),
    };
  };

  it.each([
    ['weight', '80', 80, ['80x8', '80x8', '80x8']],
    ['reps', '5', 5, ['100x5', '100x5', '100x5']],
  ])('keeps the %s just typed on the next set', (field, typed, shown, written) => {
    const s = session();
    s.open(0, field);
    s.type(0, typed);
    s.open(1, field);
    expect(s.openRows()).toEqual([1]);
    expect(s.value(1)).toBe(shown);
    s.close(1);
    for (const i of [0, 1, 2]) s.log(i);
    expect([...s.logs.values()]).toEqual(written);
  });

  it('keeps it going back to an earlier set, and from weight to another set\'s reps', () => {
    const s = session();
    s.open(1, 'weight');
    s.type(1, '80');
    s.open(0, 'weight');
    expect(s.value(0)).toBe(100);
    s.open(1, 'reps');
    s.type(1, '5');
    s.open(2, 'weight');
    expect(s.value(2)).toBe(80);
    s.close(2);
    for (const i of [0, 1, 2]) s.log(i);
    expect([...s.logs.values()]).toEqual(['100x8', '80x5', '80x5']);
  });

  it.each(['', 'abc', '0'])('saves nothing for a typed %j', (typed) => {
    const s = session();
    s.open(0, 'weight');
    s.type(0, typed);
    s.open(1, 'weight');
    expect(s.saved).toEqual([]);
    expect(s.value(1)).toBe(100);
  });

  it('writes no override for an editor closed unchanged', () => {
    const s = session();
    for (const field of ['weight', 'reps']) {
      s.open(0, field);
      s.open(1, field);
      s.close(1);
    }
    expect(s.saved).toEqual([]);
  });
});

describe('"Finish workout" moving under a double tap', () => {
  const setup = () => {
    const finished = [];
    const view = renderHook(() => {
      const { admitLogTap, admitFinishTap } = useExerciseAccordion({ resetKey: 'day' });
      const tree = SessionFinish({
        ledger: { done: 1, total: 1 }, completionPercentage: 100, admitTap: admitFinishTap, onToggleComplete: () => finished.push(true),
      });
      return { admitLogTap, button: find(tree, (node) => node.props.children === 'Finish workout')[0] };
    });
    view.result.current.admitLogTap({ setKey: 'a', index: 0, at: 1000, x: 360, y: 500, keyboard: false, closesCard: true });
    const click = (timeStamp, clientX, detail = 1) => view.result.current.button.props.onClick({ detail, timeStamp, clientX, clientY: 500 });
    return { finished, click };
  };

  it('ignores the second tap on the spot', () => {
    const { finished, click } = setup();
    for (const after of [100, 200, 450, 700]) click(1000 + after, 350);
    expect(finished).toEqual([]);
  });

  it.each([['aimed elsewhere', 1300, 195, 1], ['later', 1900, 360, 1], ['from the keyboard', 1100, 0, 0]])('takes a press %s', (_, at, x, detail) => {
    const { finished, click } = setup();
    click(at, x, detail);
    expect(finished).toEqual([true]);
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
