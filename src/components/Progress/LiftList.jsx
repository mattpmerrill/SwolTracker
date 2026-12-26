import LiftThumb from '../Maxes/LiftThumb';
import { findMotion } from '../../lib/exerciseMotion';
import { anyHasFigure, describeChange, describeTrend, sparklinePoints, trendWeekSpan } from '../../lib/liftBoard';

const SPARK_W = 72;
const SPARK_H = 30;

function Sparkline({ row }) {
  return (
    <svg
      viewBox={`0 0 ${SPARK_W} ${SPARK_H}`}
      role="img"
      aria-label={describeTrend(row)}
      className="w-10 min-[390px]:w-18 h-auto shrink-0 fill-none stroke-ash stroke-2"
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
    <li className="min-h-21 flex items-center gap-2 min-[390px]:gap-3 px-5 py-2.5 border-b border-line">
      {showThumb && <LiftThumb lift={row.lift} body={body} />}
      <div className="min-w-0 flex-1">
        <p className="text-base font-semibold leading-snug break-words">{row.lift}</p>
        <p className="type-figure mt-0.5 text-sm text-ash">
          {row.max === null ? 'No recorded max' : <>Recorded max <span className="whitespace-nowrap">{row.max} lb</span></>}
        </p>
      </div>
      {row.estimate !== null && (
        <>
          <Sparkline row={row} />
          <p className="shrink-0 min-w-14 min-[390px]:min-w-16 text-right type-figure">
            <span className="sr-only">Estimated max </span>
            <span className="block text-[25px] leading-tight font-bold">{row.estimate}</span>
            <span className="sr-only"> lb, change </span>
            <span className={`block text-sm whitespace-nowrap ${change?.direction === 'down' ? 'text-warn' : change?.direction === 'up' ? 'text-chalk' : 'text-ash'}`}>
              {change?.text ?? 'lb'}
            </span>
          </p>
        </>
      )}
    </li>
  );
}

/** One row per lift: the estimate and its trend beside the recorded max. Rows come from buildLiftRows. */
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
      <div className="flex items-baseline justify-between gap-3 pt-5">
        <h3 id="lifts-heading" className="text-[17px] font-semibold">{weeks ? 'Estimated max' : 'Recorded max'}</h3>
        {weeks > 0 && <span className="text-sm text-ash">last {weeks} weeks</span>}
      </div>
      <p className="mt-1 mb-3 max-w-prose text-sm text-ash text-pretty">
        {weeks > 0
          ? 'Large figures are estimated from your best set each week. Your recorded max, under Maxes, decides the weight when your program gives a percentage.'
          : 'Your recorded max decides the weight when your program gives a percentage. An estimate and trend appear after two weeks of logged sets.'}
      </p>
      <ul className="-mx-5 grid border-t border-line @3xl:grid-cols-2 @3xl:gap-x-6">
        {rows.map((row) => <LiftRow key={row.lift} row={row} body={body} showThumb={showThumb} />)}
      </ul>
    </section>
  );
}
