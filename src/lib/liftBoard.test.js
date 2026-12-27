import { describe, expect, it } from 'vitest';
import { anyHasFigure, buildLiftRows, buildMaxRows, describeChange, describePosition, describeTrend, percentTable, sparklinePoints, trendWeekSpan, canCropFigure } from './liftBoard';

const trend = (lift, ...values) => ({
  lift,
  points: values.map((e1rm, i) => ({ week: i + 1, e1rm })),
  latest: values[values.length - 1],
  change: values[values.length - 1] - values[0],
});

describe('buildLiftRows', () => {
  it('gives one row per lift with both numbers', () => {
    const rows = buildLiftRows({ maxes: { Deadlift: 295 }, trends: [trend('Deadlift', 240, 255)] });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ lift: 'Deadlift', max: 295, estimate: 255, change: 15 });
  });

  it('orders estimates heaviest first, then max-only lifts heaviest first, ties by name', () => {
    const rows = buildLiftRows({
      maxes: { Row: 155, Press: 115, Squat: 245, Deadlift: 295, Curl: 60, Bench: 155 },
      trends: [trend('Press', 100, 95), trend('Squat', 215, 230)],
    });
    expect(rows.map((row) => row.lift)).toEqual(['Squat', 'Press', 'Deadlift', 'Bench', 'Row', 'Curl']);
  });

  it('keeps a lift that has only an estimate or only a max', () => {
    const rows = buildLiftRows({ maxes: { Row: 155 }, trends: [trend('Dip', 90, 95)] });
    expect(rows.map((row) => [row.lift, row.max, row.estimate])).toEqual([['Dip', null, 95], ['Row', 155, null]]);
  });

  it('handles nothing at all', () => {
    expect(buildLiftRows()).toEqual([]);
    expect(buildLiftRows({ maxes: null, trends: null })).toEqual([]);
  });
});

describe('buildMaxRows', () => {
  it('lists heaviest first and passes the stored value through', () => {
    expect(buildMaxRows({ Press: '115', Deadlift: 295, Bare: 0 })).toEqual([
      { lift: 'Deadlift', weight: 295 }, { lift: 'Press', weight: '115' }, { lift: 'Bare', weight: 0 },
    ]);
  });
});

describe('words', () => {
  it('signs a change, with a true minus for a drop', () => {
    expect(describeChange(20)).toEqual({ text: '+20 lb', direction: 'up' });
    expect(describeChange(-5)).toEqual({ text: '\u22125 lb', direction: 'down' });
    expect(describeChange(0)).toEqual({ text: 'No change', direction: 'flat' });
    expect(describeChange(null)).toBeNull();
  });

  it('says a trend in text', () => {
    expect(describeTrend(trend('Deadlift', 240, 255))).toBe('Deadlift estimated max in each logged week, oldest first: 240, 255 lb');
    expect(describeTrend({ lift: 'Row', points: [] })).toBe('');
  });

  it('counts the weeks on screen', () => {
    expect(trendWeekSpan([{ points: [{ week: 2 }, { week: 4 }] }, { points: [{ week: 5 }] }])).toBe(4);
    expect(trendWeekSpan([{ points: [] }])).toBe(0);
  });

  it('splits a program position into figure and total, and leaves other states as phrases', () => {
    expect(describePosition({ headline: 'Week 4 of 8', subline: 'Base' }))
      .toEqual({ figure: '4', total: 'of 8', caption: 'program week', detail: 'Base' });
    expect(describePosition({ headline: 'Finished', subline: 'Last program: Base' }))
      .toMatchObject({ figure: null, phrase: 'Finished', caption: 'Last program: Base' });
    expect(describePosition({ headline: '', subline: 'This week' }))
      .toMatchObject({ figure: null, phrase: 'This week', caption: '' });
  });
});

describe('drawing', () => {
  it('keeps a small change shallow and draws up as up', () => {
    const ys = (values) => sparklinePoints(values, 72, 30).split(' ').map((p) => Number(p.split(',')[1]));
    const [a, b] = ys([200, 205]);
    expect(a - b).toBeGreaterThan(0);
    expect(a - b).toBeLessThan(10);
    const [c, d] = ys([100, 200]);
    expect(c - d).toBeCloseTo(26, 0);
    expect(sparklinePoints([], 72, 30)).toBe('');
  });

  it('rounds the percent table to 5 lb', () => {
    expect(percentTable(185).map((row) => row.weight)).toEqual([120, 130, 140, 150, 155, 165]);
  });

  it('reserves the figure column only when some lift has a figure', () => {
    const rows = [{ lift: 'A' }, { lift: 'B' }];
    expect(anyHasFigure(rows, () => null)).toBe(false);
    expect(anyHasFigure(rows, (name) => (name === 'B' ? { id: 'b' } : null))).toBe(true);
  });
});

describe('the program position names the length once', () => {
  const detail = (subline) => describePosition({ headline: 'Week 4 of 8', subline }).detail;

  it('drops a name that only repeats the number of weeks', () => {
    expect([detail('8-Week Program'), detail('8 week block'), detail('8-Weeks')]).toEqual(['', '', '']);
  });

  it('keeps a name with words of its own, or another number', () => {
    expect(detail('Strength Base')).toBe('Strength Base');
    expect(detail('8-Week Squat Program')).toBe('8-Week Squat Program');
    expect(detail('12-Week Program')).toBe('12-Week Program');
    expect(detail('Program')).toBe('Program');
  });
});

describe('canCropFigure', () => {
  it('crops low, wide lifts so pulling lifts read apart', () => {
    for (const lift of ['Deadlift', 'Romanian Deadlift', 'Barbell Row', 'Barbell Back Squat', 'Barbell Bench Press']) {
      expect(canCropFigure(lift), lift).toBe(true);
    }
  });

  it('leaves tall movements whole', () => {
    for (const lift of ['Overhead Press', 'Pull-ups', 'Incline Bench Press', 'Upright Row', 'Overhead Squat', 'Rowing Machine']) {
      expect(canCropFigure(lift), lift).toBe(false);
    }
  });
});
