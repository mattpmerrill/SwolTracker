/** Chad's mark: a speech bubble holding a barbell. Blue is his colour and nothing else uses it. */
export default function ChadMark({ className = 'w-10 h-10' }) {
  return (
    <svg viewBox="0 0 40 40" aria-hidden="true" className={`shrink-0 ${className}`}>
      <path d="M9 3h22a7 7 0 0 1 7 7v14a7 7 0 0 1-7 7H19l-8.3 6.4A1 1 0 0 1 9 36.6V31a7 7 0 0 1-7-7V10a7 7 0 0 1 7-7Z" className="fill-chad" />
      <g className="fill-chad-ink">
        <rect x="8" y="14" width="3" height="6" rx="0.75" />
        <rect x="12.25" y="10.5" width="4" height="13" rx="1" />
        <rect x="16.25" y="15.75" width="7.5" height="2.5" />
        <rect x="23.75" y="10.5" width="4" height="13" rx="1" />
        <rect x="29" y="14" width="3" height="6" rx="0.75" />
      </g>
    </svg>
  );
}
