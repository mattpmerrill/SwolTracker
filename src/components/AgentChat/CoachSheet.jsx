import { X } from 'lucide-react';
import IconButton from '../ui/IconButton';

/**
 * The frame both coach panels share: a bottom sheet on a phone, a side sheet from 1024px. The header
 * says in one line which coach this is, after an optional mark. The footer stays above the keyboard: only the middle scrolls.
 */
export default function CoachSheet({ label, title, description, closeLabel, onClose, mark = null, actions = null, children, footer }) {
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center lg:items-stretch lg:justify-end">
      <div className="absolute inset-0 bg-ground/80" onClick={onClose} aria-hidden="true" />
      <div
        role="dialog"
        aria-label={label}
        className="relative flex flex-col w-full max-w-lg h-[92dvh] bg-raise rounded-t-sheet border-t border-x border-line lg:h-auto lg:rounded-none lg:border-y-0 lg:border-r-0"
      >
        <div className="flex items-start gap-2 pl-5 pr-2 pt-3 pb-3 border-b border-line shrink-0">
          {mark}
          <div className="min-w-0 flex-1 pt-1">
            <h2 className="type-title text-xl text-chalk">{title}</h2>
            <p className="mt-1 text-sm text-ash">{description}</p>
          </div>
          {actions}
          <IconButton label={closeLabel} onClick={onClose}>
            <X aria-hidden="true" className="w-5 h-5" />
          </IconButton>
        </div>
        {children}
        <div className="shrink-0 border-t border-line px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))]">{footer}</div>
      </div>
    </div>
  );
}
