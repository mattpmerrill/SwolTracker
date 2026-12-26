import { Check } from 'lucide-react';
import { FOCUS_RING } from '../ui/styles';

/**
 * The page both onboarding paths share: the name, where you are in plain words and a segmented bar,
 * one column of content, and the actions kept at the bottom of the screen.
 */
export default function OnboardingShell({ step, total, children, footer = null }) {
  return (
    <div className="min-h-dvh bg-ground text-chalk flex flex-col">
      <header className="w-full max-w-xl mx-auto px-5 pt-[calc(1.25rem+env(safe-area-inset-top,0px))]">
        <div className="flex items-baseline justify-between gap-3">
          <span className="type-title text-base">SwolTracker</span>
          <span className="text-sm text-ash type-figure">Step {step} of {total}</span>
        </div>
        <div aria-hidden="true" className="mt-3 flex gap-1">
          {Array.from({ length: total }, (_, i) => (
            <span key={i} className={`h-1 flex-1 rounded-full ${i + 1 < step ? 'bg-chalk' : i + 1 === step ? 'bg-ember' : 'bg-raise-2'}`} />
          ))}
        </div>
      </header>
      <main className="flex-1 w-full max-w-xl mx-auto px-5 py-8">{children}</main>
      {footer && (
        <div className="sticky bottom-0 bg-ground border-t border-line">
          <div className="w-full max-w-xl mx-auto px-5 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))]">{footer}</div>
        </div>
      )}
    </div>
  );
}

export function StepHeading({ title, children }) {
  return (
    <div>
      <h2 className="type-title text-3xl text-chalk">{title}</h2>
      {children && <p className="mt-2 text-base text-ash">{children}</p>}
    </div>
  );
}

/** One choice as a row: a round mark for one-of, a square one for any-of. */
export function OptionRow({ selected, multiple = false, label, hint, onClick }) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={`w-full min-h-14 flex items-center gap-3 py-2 text-left border-b border-line hover:bg-raise transition-colors ${FOCUS_RING}`}
    >
      <span
        aria-hidden="true"
        className={`w-5 h-5 shrink-0 inline-flex items-center justify-center border ${multiple ? 'rounded' : 'rounded-full'} ${selected ? 'bg-chalk border-chalk text-ground' : 'border-edge'}`}
      >
        {selected && <Check className="w-3.5 h-3.5" strokeWidth={3} />}
      </span>
      <span className="min-w-0">
        <span className={`block text-base ${selected ? 'font-semibold text-chalk' : 'text-chalk'}`}>{label}</span>
        {hint && <span className="block text-sm text-ash">{hint}</span>}
      </span>
    </button>
  );
}
