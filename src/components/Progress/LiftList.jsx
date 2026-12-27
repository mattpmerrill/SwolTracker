import LiftThumb from '../Maxes/LiftThumb';
import { findMotion } from '../../lib/exerciseMotion';
import { anyHasFigure, describeChange, describeTrend, sparklinePoints, trendWeekSpan } from '../../lib/liftBoard';

const SPARK_W = 48;
const SPARK_H = 22;
// Below 672px a row is three lines; above it, one line under these column headings.
const COLUMNS = '@2xl:grid-cols-[minmax(0,1fr)_7rem_9rem_7rem]';

function Sparkline({ row }) {
  return (
    <svg
      viewBox={`0 0 ${SPARK_W} ${SPARK_H}`}
      role="img"
      aria-label={describeTrend(row)}
      className="w-12 h-auto shrink-0 fill-none stroke-ash stroke-2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <polyline points={sparklinePoints(row.points.map((point) => point.e1rm), SPARK_W, SPARK_H)} />
    </svg>
  );
}

function LiftRow({ row, body, showThumb }) {
  const change = describeChange(row.change);
  return (
    <li className="flex items-center gap-3 px-5 py-2.5 border-b border-line">
      {showThumb && <LiftThumb lift={row.lift} body={body} />}
      <div className={`min-w-0 flex-1 grid grid-cols-[auto_1fr] items-center gap-x-3 ${COLUMNS}`}>
        <p className="col-span-2 @2xl:col-span-1 text-base font-semibold leading-snug break-words">{row.lift}</p>
        {row.estimate !== null ? (
          <>
            <p className="type-figure whitespace-nowrap leading-tight">
              <span className="sr-only">Estimated max </span>
              <span className="text-[25px] font-bold">{row.estimate}</span>
              <span className="ml-1 text-sm text-ash">lb</span>
              <span aria-hidden="true" className="ml-1.5 text-sm text-ash @2xl:hidden">est. max</span>
            </p>
            <div className="flex items-center justify-end gap-2 @2xl:justify-start">
              <Sparkline row={row} />
              {change && (
                <p className={`type-figure min-w-12 text-right text-sm whitespace-nowrap ${change.direction === 'down' ? 'text-warn' : change.direction === 'up' ? 'text-done font-semibold' : 'text-ash'}`}>
                  <span className="sr-only">Change </span>
                  {change.text}
                </p>
              )}
            </div>
          </>
        ) : (
          <>
            <span className="hidden @2xl:block" />
            <span className="hidden @2xl:block" />
          </>
        )}
        <p className="col-span-2 @2xl:col-span-1 @2xl:text-right type-figure text-sm text-ash @2xl:text-base">
          {row.max === null ? 'No recorded max' : (
            <>
              <span className="@2xl:sr-only">Recorded max </span>
              <span className="whitespace-nowrap">{row.max} lb</span>
            </>
          )}
        </p>
      </div>
    </li>
  );
}

/** One row per lift: the estimate and its trend, and the recorded max. Rows come from buildLiftRows. */
export default function LiftList({ rows, body }) {
  if (rows.length === 0) {
    return (
      <p className="pt-5 max-w-prose text-ash">
        No lifts yet. Add a one-rep max under Maxes and log your sets; a trend appears after two weeks.
      </p>
    );
  }
  const weeks = trendWeekSpan(rows);
  const showThumb = anyHasFigure(rows, findMotion);
  return (
    <section aria-labelledby="lifts-heading">
      <div className="flex items-baseline justify-between gap-3 pt-4">
        <h3 id="lifts-heading" className="text-[17px] font-semibold">Your lifts</h3>
        {weeks > 0 && <span className="text-sm text-ash">last {weeks} weeks</span>}
      </div>
      <p className="mt-0.5 mb-3 text-sm text-ash text-pretty">
        {weeks > 0 ? 'Percentage sets use the recorded max.' : 'Estimates appear after two weeks of logged sets.'}
      </p>
      {weeks > 0 && (
        <div aria-hidden="true" className="hidden @2xl:flex gap-3 pb-1 text-sm text-ash">
          {showThumb && <span className="w-18 shrink-0" />}
          <div className={`min-w-0 flex-1 grid gap-x-3 ${COLUMNS}`}>
            <span>Lift</span>
            <span>Estimate</span>
            <span>Trend</span>
            <span className="text-right">Recorded max</span>
          </div>
        </div>
      )}
      <ul className="-mx-5 border-t border-line">
        {rows.map((row) => <LiftRow key={row.lift} row={row} body={body} showThumb={showThumb} />)}
      </ul>
    </section>
  );
}
