import Button from '../ui/Button';

/**
 * Shown when a logged set produces a new estimated 1RM. Offers "Save as new max" (never auto-saves)
 * and a dismiss. It shares the rest timer's dock and sits above the timer while that runs, and the
 * wrapper is pointer-events-none so it never blocks set logging beside it.
 */
export default function EstimatedPrBanner({ pr, onSave, onDismiss }) {
  if (!pr) return null;

  return (
    <div
      className="fixed left-(--rail-w) right-0 z-[90] pointer-events-none"
      style={{ bottom: 'calc(var(--tabbar-h, calc(76px + env(safe-area-inset-bottom, 0px))) + var(--rest-h, 0px))' }}
    >
      <div role="status" data-dock className="pointer-events-auto mx-auto max-w-[520px] bg-raise-2 border-t border-edge lg:rounded-t-control px-5 py-3">
        <p className="text-base font-bold text-chalk">Estimated PR</p>
        <p className="text-sm text-ash break-words">
          {pr.exerciseName}, about <span className="type-figure font-semibold text-chalk">{pr.estMax} lb</span>
        </p>
        <div className="flex gap-2 mt-2">
          <Button onClick={onSave} className="flex-1 min-h-11">Save as new max</Button>
          <Button variant="quiet" onClick={onDismiss} className="min-h-11">Dismiss</Button>
        </div>
      </div>
    </div>
  );
}
