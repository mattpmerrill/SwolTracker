import { describePosition } from '../../lib/liftBoard';

const FIGURE = 'type-figure text-[52px] leading-none font-bold';

/**
 * Workouts done and where the lifter is in their program, as figures.
 * `programStatus` comes from buildProgramStatus, which owns every word of the position.
 */
export default function ProgressStats({ totalCompletedWorkouts, programStatus }) {
  const position = describePosition(programStatus);
  return (
    <div className="grid grid-cols-2 gap-5 @2xl:flex @2xl:gap-x-20 -mx-5 px-5 pt-4 pb-4 border-b border-line">
      <div>
        <p className={FIGURE}>{totalCompletedWorkouts}</p>
        <p className="mt-1 text-sm text-ash">{totalCompletedWorkouts === 1 ? 'workout done' : 'workouts done'}</p>
      </div>
      <div className="min-w-0">
        {position.figure ? (
          <p className={FIGURE}>
            {position.figure}
            <span className="ml-2 text-2xl font-medium tracking-normal text-ash">{position.total}</span>
          </p>
        ) : (
          <p className="type-title text-[25px] min-h-13 flex items-end">{position.phrase}</p>
        )}
        {position.caption && <p className="mt-1 text-sm text-ash break-words">{position.caption}</p>}
        {position.detail && <p className="text-sm text-ash break-words line-clamp-2">{position.detail}</p>}
      </div>
    </div>
  );
}
