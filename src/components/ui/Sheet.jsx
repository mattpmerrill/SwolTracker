import { X } from 'lucide-react';
import IconButton from './IconButton';

/** A titled sheet: from the bottom on a phone, centred on wider screens. The body scrolls. */
export default function Sheet({ title, closeLabel, onClose, children }) {
  return (
    <div className="fixed inset-0 z-50 bg-ground/80 flex items-end sm:items-center justify-center pt-[env(safe-area-inset-top,0px)] sm:p-6">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="w-full max-w-lg max-h-[92dvh] sm:max-h-[85dvh] flex flex-col bg-raise text-chalk rounded-t-sheet sm:rounded-sheet"
      >
        <div className="flex items-center justify-between pl-5 pr-2 pt-2 pb-2 border-b border-line">
          <h2 className="type-title text-xl">{title}</h2>
          <IconButton label={closeLabel} onClick={onClose}>
            <X aria-hidden="true" className="w-5 h-5" />
          </IconButton>
        </div>
        <div className="overflow-y-auto overscroll-contain px-5 pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))]">
          {children}
        </div>
      </div>
    </div>
  );
}
