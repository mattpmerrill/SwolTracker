/**
 * The lift lists on Maxes and Progress: how recorded maxes and estimated-max trends become one row
 * per lift, in which order, and in which words. Pure; the screens only lay the result out.
 *
 * Two different numbers exist for a lift. The recorded max (Maxes) sets the weight of percentage
 * sets (resolvePrescribedWeight). The estimate comes from logged sets (buildStrengthTrends).
 */

const PERCENTAGES = [65, 70, 75, 80, 85, 90];
// A sparkline's height stands for at least this share of the lift's top value, so a 5 lb wobble
// stays a wobble instead of being stretched to the same slope as a 50 lb gain.
const MIN_SPARK_SPAN = 0.1;

const asWeight = (value) => {
  const number = Number(value);
  return value !== null && value !== undefined && value !== '' && Number.isFinite(number) ? number : null;
};

const heaviestThenName = (pick) => (a, b) => (pick(b) ?? -1) - (pick(a) ?? -1) || a.lift.localeCompare(b.lift);

/** Recorded maxes as rows, heaviest first. The stored value is passed through for editing. */
export function buildMaxRows(maxes) {
  return Object.entries(maxes || {})
    .map(([lift, weight]) => ({ lift, weight }))
    .sort(heaviestThenName((row) => asWeight(row.weight)));
}

/**
 * One row per lift. Lifts with an estimate come first (heaviest estimate first), then lifts that only
 * have a recorded max (heaviest first). Ties go by name, so the order never depends on object order.
 *
 * @returns {Array<{lift: string, max: number|null, estimate: number|null, change: number|null,
 *   points: Array<{week: number, e1rm: number}>}>}
 */
export function buildLiftRows({ maxes, trends } = {}) {
  const rows = new Map();
  for (const [lift, weight] of Object.entries(maxes || {})) {
    rows.set(lift, { lift, max: asWeight(weight), estimate: null, change: null, points: [] });
  }
  for (const trend of trends || []) {
    const row = rows.get(trend.lift) ?? { lift: trend.lift, max: null };
    rows.set(trend.lift, {
      ...row,
      estimate: asWeight(trend.latest),
      change: trend.points?.length > 1 ? trend.change : null,
      points: trend.points ?? [],
    });
  }
  const all = [...rows.values()];
  return [
    ...all.filter((row) => row.estimate !== null).sort(heaviestThenName((row) => row.estimate)),
    ...all.filter((row) => row.estimate === null).sort(heaviestThenName((row) => row.max)),
  ];
}

/** Weeks from the first to the last estimate on screen, inclusive; 0 when there is none. */
export function trendWeekSpan(rows) {
  const weeks = (rows || []).flatMap((row) => row.points.map((point) => point.week));
  return weeks.length ? Math.max(...weeks) - Math.min(...weeks) + 1 : 0;
}

/** A change as text and direction. The sign is in the text, so color is never the only signal. */
export function describeChange(change) {
  if (change === null || change === undefined) return null;
  if (change === 0) return { text: 'No change', direction: 'flat' };
  return change > 0
    ? { text: `+${change} lb`, direction: 'up' }
    : { text: `\u2212${-change} lb`, direction: 'down' };
}

/** What a sparkline shows, in words. */
export function describeTrend({ lift, points }) {
  if (!points?.length) return '';
  const values = points.map((point) => point.e1rm).join(', ');
  return `${lift} estimated max in each logged week, oldest first: ${values} lb`;
}

/** SVG polyline points for a sparkline of the values, inside `width` x `height`. */
export function sparklinePoints(values, width, height, pad = 2) {
  if (!values?.length) return '';
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = Math.max(max - min, max * MIN_SPARK_SPAN) || 1;
  const low = (min + max) / 2 - span / 2;
  const step = values.length > 1 ? (width - pad * 2) / (values.length - 1) : 0;
  return values
    .map((value, i) => {
      const x = pad + i * step;
      const y = height - pad - ((value - low) / span) * (height - pad * 2);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
}

/** Working weights at the usual percentages of a max, to the nearest 5 lb. */
export function percentTable(max) {
  return PERCENTAGES.map((percent) => ({ percent, weight: Math.round(((max || 0) * percent) / 100 / 5) * 5 }));
}

/** "8-Week Program" beside "4 of 8" says the length twice; a name with words of its own stays. */
function onlyRepeatsLength(name, weeks) {
  const rest = name.replace(new RegExp(`\\b${weeks}[- ]?weeks?\\b`, 'i'), '');
  return rest !== name && /^\s*(program|plan|block|cycle)?\s*$/i.test(rest);
}

/**
 * The program position as a big figure. buildProgramStatus owns the words; this only splits
 * "Week 4 of 8" into the figure and the rest. Anything else is shown as the phrase it is.
 */
export function describePosition(programStatus) {
  const { headline = '', subline = '' } = programStatus || {};
  const match = /^Week (\d+) of (\d+)$/.exec(headline);
  if (match) {
    const detail = onlyRepeatsLength(subline, match[2]) ? '' : subline;
    return { figure: match[1], total: `of ${match[2]}`, caption: 'program week', detail };
  }
  return { figure: null, total: '', caption: headline ? subline : '', detail: '', phrase: headline || subline };
}

/** True when any lift in the list has a figure, so every row keeps the thumbnail column aligned. */
export function anyHasFigure(rows, hasFigure) {
  return (rows || []).some((row) => Boolean(hasFigure(row.lift)));
}

// Lifts whose figure stands low and wide in its frame, so the thumbnail can crop closer without
// cutting a head or a bar. Standing and overhead movements fill the frame and must not be cropped.
const LOW_LIFT = /deadlift|squat|\brow\b|bench press|hip thrust/i;
const TALL_LIFT = /incline|overhead|upright|jump/i;

/** True when a lift's thumbnail can show its figure larger. */
export function canCropFigure(lift) {
  return LOW_LIFT.test(lift) && !TALL_LIFT.test(lift);
}
