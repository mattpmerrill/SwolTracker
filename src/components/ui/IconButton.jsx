import { FOCUS_RING } from './styles';

/** An icon with no visible text, so the label is required. 44px, the smallest comfortable thumb target. */
export default function IconButton({ label, type = 'button', className = '', children, ...props }) {
  return (
    <button
      type={type}
      aria-label={label}
      className={`relative w-11 h-11 shrink-0 inline-flex items-center justify-center rounded-control text-ash hover:text-chalk hover:bg-raise-2 transition-colors disabled:opacity-40 ${FOCUS_RING} ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}
