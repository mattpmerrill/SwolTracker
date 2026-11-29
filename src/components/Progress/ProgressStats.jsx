import { Flame, TrendingUp } from 'lucide-react';

/**
 * Progress stats grid: workouts completed and where the lifter is in their program.
 * `programStatus` comes from buildProgramStatus, which owns every word shown in the second card.
 */
export default function ProgressStats({
  totalCompletedWorkouts,
  programStatus,
}) {
  return (
    <div className="grid grid-cols-2 gap-4 mb-6">
      <div className="bg-gradient-to-br from-orange-500/10 to-red-500/10 rounded-2xl p-5 border border-orange-500/20">
        <Flame className="w-8 h-8 text-orange-500 mb-3" />
        <p className="text-3xl font-bold">{totalCompletedWorkouts}</p>
        <p className="text-sm text-zinc-400">Workouts Completed</p>
      </div>
      <div className="min-w-0 bg-gradient-to-br from-green-500/10 to-emerald-500/10 rounded-2xl p-5 border border-green-500/20">
        <TrendingUp className="w-8 h-8 text-green-500 mb-3" />
        {/* A phrase, not a number: smaller than the count beside it so 'Week 4 of 12' stays on one line. */}
        <p className="text-xl font-bold leading-9">{programStatus.headline}</p>
        {programStatus.subline && <p className="text-sm text-zinc-400 line-clamp-2 break-words">{programStatus.subline}</p>}
      </div>
    </div>
  );
}
