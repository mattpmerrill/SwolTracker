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
      vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });
      const view = renderHook(() => WorkoutScreen(props));
      const [card] = pathsTo(view.result.current, ExerciseCard);
      card.at(-1).props.admitLogTap({ at: 1000, x: 360, y: 600, keyboard: false, setKey: 'a', index: 0, closesCard: true });
      const [path] = pathsTo(view.result.current, entry);

      expect(click(path, { at: 1200, x: 355, y: 604 })).toBe(false);
      expect(click(path, { at: 1200, detail: 0 }), 'the keyboard').toBe(true);
      expect(click(path, { at: 1200, x: 100, y: 600 }), 'aimed elsewhere').toBe(true);
      expect(click(path, { at: 2000, x: 360, y: 600 }), 'a moment later').toBe(true);
    },
  );
});
