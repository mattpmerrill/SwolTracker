import { LiftList, ProgressStats } from '../components/Progress';
import { figureBody } from '../lib/exerciseMotion';
import { buildLiftRows } from '../lib/liftBoard';

/**
 * Progress tab screen composition
 */
export default function ProgressScreen({
  user,
  totalCompletedWorkouts,
  programStatus,
  strengthTrends,
}) {
  return (
    <div className="@container mx-auto max-w-3xl">
      <h2 className="type-title text-[32px]">Progress</h2>
      <ProgressStats totalCompletedWorkouts={totalCompletedWorkouts} programStatus={programStatus} />
      <LiftList rows={buildLiftRows({ maxes: user?.maxes, trends: strengthTrends })} body={figureBody(user)} />
    </div>
  );
}
