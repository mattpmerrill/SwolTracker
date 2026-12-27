import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import DaySelector from './DaySelector';
import { getWeekDates } from '../../utils/date';

const training = { focus: 'Legs', exercises: [{ name: 'Squat', sets: 3 }] };
const week = Object.fromEntries(['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'].map((day) => [day, training]));

// Saturday 2026-12-26, on week 1 of a program.
const render = (programStartDate) => renderToStaticMarkup(
  <DaySelector
    currentDay="Saturday"
    currentWeek={1}
    actualCurrentWeek={1}
    todayDayName="Saturday"
    todayDate="2026-12-26"
    programStartDate={programStartDate}
    weekDates={getWeekDates(programStartDate, 1)}
    workoutProgram={{ 1: week }}
  />,
);
const notLogged = (html) => [...html.matchAll(/aria-label="(\w+), not logged/g)].map((match) => match[1]);

describe('DaySelector before the program started', () => {
  it('marks nothing not logged when the program starts next Monday', () => {
    expect(notLogged(render('2026-12-28'))).toEqual([]);
  });

  it('marks only the days from a Thursday start on', () => {
    expect(notLogged(render('2026-12-24'))).toEqual(['Thursday', 'Friday']);
  });
});
