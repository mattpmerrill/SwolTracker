import { Loader2 } from 'lucide-react';
import { describeFailure, describeProgress } from '../../../lib/programBuilderFlow';
import { PRIMARY_BUTTON, QUIET_BUTTON, SCREEN_HEADING, SECONDARY_BUTTON } from './styles';

/** While the program is being written: real progress from the engine's events, and a Stop that really stops. */
export function GeneratingScreen({ state, actions, headingRef }) {
  const weekCount = state.runBrief.weekCount;
  const progress = describeProgress(state.progress, weekCount);
  return (
    <div className="space-y-6">
      <div>
        <h2 ref={headingRef} tabIndex={-1} className={SCREEN_HEADING}>Writing your program</h2>
        {progress.programName && <p className="mt-1 text-base font-semibold text-orange-300">{progress.programName}</p>}
      </div>

      <div>
        <div className="flex items-center gap-2 text-base text-white" role="status" aria-live="polite">
          <Loader2 aria-hidden="true" className="w-5 h-5 shrink-0 motion-safe:animate-spin text-orange-400" />
          <span data-testid="builder-progress">{progress.headline}</span>
        </div>
        <div
          role="progressbar"
          aria-label="Weeks written"
          aria-valuemin={0}
          aria-valuemax={weekCount}
          aria-valuenow={progress.weeksDone}
          aria-valuetext={`${progress.weeksDone} of ${weekCount} weeks written`}
          className="mt-3 h-2 rounded-full bg-zinc-800 overflow-hidden"
        >
          <div className="h-full rounded-full bg-orange-500 transition-[width] duration-500" style={{ width: `${Math.round(progress.fraction * 100)}%` }} />
        </div>
      </div>

      <p className="text-sm text-zinc-300">Nothing is saved until you choose to save it. You can stop at any time.</p>

      <button type="button" data-testid="builder-stop" onClick={actions.stop} className={`${SECONDARY_BUTTON} w-full`}>Stop</button>
    </div>
  );
}

/** After Stop: nothing was saved, and the request is still there to send again. */
export function CancelledScreen({ actions, headingRef }) {
  return (
    <div className="space-y-6">
      <div>
        <h2 ref={headingRef} tabIndex={-1} className={SCREEN_HEADING}>Stopped</h2>
        <p className="mt-1 text-sm text-zinc-300">Nothing was saved.</p>
      </div>
      <div className="space-y-2">
        <button type="button" onClick={actions.start} className={PRIMARY_BUTTON}>Write my program</button>
        <button type="button" onClick={actions.changeRequest} className={`${SECONDARY_BUTTON} w-full`}>Change the request</button>
      </div>
    </div>
  );
}

/** When writing stopped before the program was whole: the engine's own sentence, and what was kept. */
export function FailedScreen({ state, actions, onClose, headingRef }) {
  const failure = describeFailure(state.failure, state.runBrief.weekCount);
  return (
    <div className="space-y-6">
      <div>
        <h2 ref={headingRef} tabIndex={-1} className={SCREEN_HEADING}>
          {state.failure.reason === 'daily_limit' ? 'Daily limit reached' : 'The program is not finished'}
        </h2>
        <p role="alert" className="mt-2 text-base text-zinc-100">{failure.message}</p>
        {failure.keptLine && <p className="mt-2 text-sm text-zinc-300">{failure.keptLine}</p>}
      </div>
      <div className="space-y-2">
        {failure.canRetry && <button type="button" data-testid="builder-retry" onClick={actions.retry} className={PRIMARY_BUTTON}>Try again</button>}
        <button type="button" onClick={actions.changeRequest} className={`${SECONDARY_BUTTON} w-full`}>Change the request</button>
        <button type="button" onClick={onClose} className={`${QUIET_BUTTON} w-full`}>Close</button>
      </div>
    </div>
  );
}
