import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import ExerciseCard from './ExerciseCard';

vi.mock('../../utils/storage', () => ({ getItem: () => null, setItem: () => {} }));

const render = (exercise, { logged = false } = {}) => renderToStaticMarkup(
  <ExerciseCard
    exercise={{ sets: 2, reps: '8', muscleGroups: 'Legs', ...exercise }}
    exerciseIndex={0}
    currentWeek={1}
    currentDay="Monday"
    userMaxes={{}}
    isWorkoutComplete={false}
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

  it('gives a bodyweight movement no weight field', () => {
    const html = render({ name: 'Pull-Ups' });
    expect(html).not.toContain('Add weight');
    expect(html).not.toContain('No weight');
  });

  it('reads "No weight" once a blank row is logged, and "Add weight" again when it is unticked', () => {
    expect(render({ name: 'Goblet Squat' }, { logged: true })).toContain('No weight');
    expect(render({ name: 'Goblet Squat' }, { logged: false })).toContain('Add weight');
  });
});
