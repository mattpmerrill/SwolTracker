// After the day's last set the card closes and the entries below move up under the finger.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '../test/hookHarness.js';
import ChadEntry from '../components/Chad/ChadEntry';
import CoachBoardEntry from '../components/AgentChat/CoachBoardEntry';
import CoachNoteCard from '../components/AgentChat/CoachNoteCard';
import ExerciseCard from '../components/Workout/ExerciseCard';
import WorkoutScreen from './WorkoutScreen';

vi.mock('react', async (importOriginal) => ({ ...(await importOriginal()), ...(await import('../test/hookHarness.js')).fakeReact }));
vi.mock('../lib/supabase', () => ({ supabase: null, db: {} }));
vi.mock('../lib/sessionNotes', () => ({ getWeekSessionNotes: async () => [], recordWeekSessionNote: () => {} }));
vi.mock('../hooks/useOverloadRecommendations', () => ({
  useOverloadRecommendations: () => ({ byExercise: {}, lastByExercise: {}, count: 0 }),
}));

afterEach(() => { vi.unstubAllGlobals(); });

/** A window that only remembers who is listening, so a test can scroll or move the pointer. */
function fakeWindow() {
  const listeners = {};
  vi.stubGlobal('window', {
    addEventListener: (type, fn) => { listeners[type] = fn; },
    removeEventListener: (type) => { delete listeners[type]; },
  });
  return (type, at = {}) => listeners[type]?.({ type, ...at });
}

/** The screen just after the only set of its last exercise was logged at (360, 600). */
function justFinished() {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });
  const view = renderHook(() => WorkoutScreen(props));
  const [card] = pathsTo(view.result.current, ExerciseCard);
  card.at(-1).props.admitLogTap({ at: 1000, x: 360, y: 600, keyboard: false, setKey: 'a', index: 0, closesCard: true });
  return view;
}

/** The elements from the root down to each element of this type. */
function pathsTo(node, type, above = [], found = []) {
  if (Array.isArray(node)) node.forEach((child) => pathsTo(child, type, above, found));
  else if (node?.props) {
    if (node.type === type) found.push([...above, node]);
    pathsTo(node.props.children, type, [...above, node], found);
  }
  return found;
}

/** Sends a click to the entry the way the page would: capture handlers first, outermost first. */
function click(path, { at, x = 300, y = 600, detail = 1 }) {
  const event = { detail, timeStamp: at, clientX: x, clientY: y, preventDefault: vi.fn(), stopPropagation: vi.fn() };
  for (const node of path.slice(0, -1)) {
    const element = typeof node.type === 'function' && node.type.name === 'StrayTapGuard' ? node.type(node.props) : node;
    element.props.onClickCapture?.(event);
    if (event.stopPropagation.mock.calls.length) return false;
  }
  return true;
}

const props = {
  workoutProgram: { 1: { Monday: { focus: 'Pull', exercises: [{ name: 'Deadlift', sets: 1, reps: 5, weight_lbs: 225 }] } } },
  currentWeek: 1,
  currentDay: 'Monday',
  actualCurrentWeek: 1,
  programStartDate: '2026-01-05',
  user: { id: 'u1', maxes: {} },
  hasAgentKey: true,
  latestCoachNote: { id: 'n1', content: 'Good week.', message_type: 'weekly_review' },
  isSetLogged: () => false,
  isWorkoutComplete: () => false,
  isWorkoutMissed: () => false,
  isWorkoutPartial: () => false,
  getCompletionPercentage: () => 0,
  getMissedReason: () => null,
  onLogSet: () => {},
};

describe('a double tap on the only set of the last exercise', () => {
  it.each([['Chad', ChadEntry], ['the Coach Board', CoachBoardEntry], ['the coach note', CoachNoteCard]])(
    'does not open %s with its second tap',
    (_, entry) => {
      const view = justFinished();
      const [path] = pathsTo(view.result.current, entry);

      expect(click(path, { at: 1200, x: 355, y: 604 })).toBe(false);
      expect(click(path, { at: 1200, detail: 0 }), 'the keyboard').toBe(true);
      expect(click(path, { at: 1200, x: 100, y: 600 }), 'aimed elsewhere').toBe(true);
      expect(click(path, { at: 2000, x: 360, y: 600 }), 'a moment later').toBe(true);
    },
  );
});

// The guard must not swallow a tap that is plainly a new gesture, even where the last set was.
describe('a tap below the session after doing something else', () => {
  const tapped = { at: 1300, x: 355, y: 604 };

  it.each([
    ['scrolling with a wheel', 'wheel'],
    ['scrolling by touch', 'pointercancel'],
    ['moving the mouse away and back', 'pointermove', { clientX: 100, clientY: 300 }],
    ['touching somewhere else', 'pointerdown', { clientX: 100, clientY: 300 }],
  ])('counts after %s', (_, type, at) => {
    const act = fakeWindow();
    const view = justFinished();
    const [path] = pathsTo(view.result.current, ChadEntry);
    act(type, at);
    expect(click(path, tapped)).toBe(true);
  });

  it('is still dropped when the pointer only trembled where it was', () => {
    const act = fakeWindow();
    const view = justFinished();
    const [path] = pathsTo(view.result.current, ChadEntry);
    act('pointerdown', { clientX: 360, clientY: 600 });
    act('pointermove', { clientX: 363, clientY: 597 });
    expect(click(path, tapped)).toBe(false);
  });

  it('counts once too late to be the second half of a double tap', () => {
    const [path] = pathsTo(justFinished().result.current, CoachBoardEntry);
    expect(click(path, { at: 1541, x: 360, y: 600 })).toBe(true);
  });

  it('starts over with the next logged set', () => {
    const act = fakeWindow();
    const view = justFinished();
    act('wheel');
    const [card] = pathsTo(view.result.current, ExerciseCard);
    card.at(-1).props.admitLogTap({ at: 3000, x: 360, y: 600, keyboard: false, setKey: 'b', index: 0, closesCard: true });
    const [path] = pathsTo(view.result.current, ChadEntry);
    expect(click(path, { at: 3200, x: 355, y: 604 })).toBe(false);
  });
});
