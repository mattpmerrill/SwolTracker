import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import ExerciseCard from './ExerciseCard';

// getItem answers from this map, keyed by the override storage key (the weight overrides for a row).
const stored = vi.hoisted(() => ({}));
vi.mock('../../utils/storage', () => ({ getItem: (key) => stored[key] ?? null, setItem: () => {} }));

const render = (exercise, { logged = false, complete = false, skipped = false } = {}) => renderToStaticMarkup(
  <ExerciseCard
    exercise={{ sets: 2, reps: '8', muscleGroups: 'Legs', ...exercise }}
    exerciseIndex={0}
    currentWeek={1}
    currentDay="Monday"
    userMaxes={{}}
    isWorkoutComplete={complete}
    isSkipped={skipped}
    isSetLogged={() => logged}
    onLogSet={() => {}}
    onAddMax={() => {}}
  />,
);

describe('ExerciseCard weight column', () => {
  it.each(['Goblet Squat', 'Lat Pulldown', 'Face Pull', 'Hip Thrust'])(
    'offers "Add weight" on %s',
    (name) => {
      const html = render({ name });
      expect(html).toContain('Add weight');
    },
  );

  it('gives a bodyweight movement its hint and no weight field', () => {
    const html = render({ name: 'Pull-Ups' });
    expect(html).toContain('s rest');
    // The visible blank-row text; the quiet button's aria-label also says "Add weight to set 1".
    expect(html).not.toContain('>Add weight<');
    expect(html).not.toContain('No weight');
  });

  it.each(['Dips (weighted)', 'Pull-Ups (25 lb)', 'Rope Crunch'])(
    'shows a weight field, not a bodyweight hint, on %s',
    (name) => {
      const html = render({ name });
      expect(html).toContain('>Add weight<');
      expect(html).not.toContain('s rest');
      expect(html).not.toContain('+ weight');
    },
  );

  it('reads "No weight" once a blank row is logged, and "Add weight" again when it is unticked', () => {
    expect(render({ name: 'Goblet Squat' }, { logged: true })).toContain('No weight');
    expect(render({ name: 'Goblet Squat' }, { logged: false })).toContain('Add weight');
  });
});

describe('ExerciseCard bodyweight row can still take a weight', () => {
  it('shows the hint and a quiet + weight button on each unlogged Pull-Ups row', () => {
    const html = render({ name: 'Pull-Ups' });
    expect(html).toContain('s rest');
    expect(html.match(/\+ weight/g)).toHaveLength(2);
    expect(html).toContain('aria-label="Add weight to set 1"');
    expect(html).toContain('aria-label="Add weight to set 2"');
    expect(html).toContain('type="button"');
  });

  it('does not show it on a logged bodyweight row, or once the workout is complete', () => {
    expect(render({ name: 'Pull-Ups' }, { logged: true })).not.toContain('+ weight');
    expect(render({ name: 'Pull-Ups' }, { complete: true })).not.toContain('+ weight');
  });

  it('does not show it on a loaded row', () => {
    expect(render({ name: 'Goblet Squat' })).not.toContain('+ weight');
  });

  it('renders a bodyweight row with a weight override as a weight row', () => {
    stored['weightOverrides-1-Monday-Pull-Ups'] = { 0: 25, 1: 25 };
    try {
      const html = render({ name: 'Pull-Ups' });
      expect(html).toMatch(/>25<span[^>]*> lb<\/span>/);
      expect(html).not.toContain('+ weight');
      expect(html).not.toContain('s rest');
    } finally {
      delete stored['weightOverrides-1-Monday-Pull-Ups'];
    }
  });
});

describe('ExerciseCard on a skipped day', () => {
  const squat = { name: 'Goblet Squat', percentages: [75, 75] };
  // With a weight on the row, the percent is written out only on the set to do now.
  const key = 'weightOverrides-1-Monday-Goblet Squat';
  beforeEach(() => { stored[key] = { 0: 90, 1: 90 }; });
  afterEach(() => { delete stored[key]; });

  it('quiets the rows and offers no set as the one to do now', () => {
    const html = render(squat, { skipped: true });
    expect(html).not.toContain('text-ember');
    expect(html).toContain('border-dashed');
    expect(html).toContain('<span class="sr-only">75% of max</span>');
    expect(render(squat)).toContain('text-ember');
  });

  it('still logs on a tap, as before', () => {
    const html = render(squat, { skipped: true });
    expect(html).toContain('cursor-pointer');
    expect(html).not.toMatch(/disabled="" aria-pressed/);
  });
});
