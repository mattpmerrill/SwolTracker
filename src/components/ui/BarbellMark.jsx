/** The app mark: a loaded barbell seen from the front. public/icons is drawn from the same shapes. */
export default function BarbellMark({ className = 'w-7 h-5' }) {
  return (
    <svg viewBox="0 0 28 20" aria-hidden="true" className={`shrink-0 ${className}`}>
      <g className="fill-chalk">
        <rect x="0" y="5" width="4" height="10" rx="1" />
        <rect x="10.5" y="8.5" width="7" height="3" />
        <rect x="24" y="5" width="4" height="10" rx="1" />
      </g>
      <g className="fill-ember">
        <rect x="5.5" y="0" width="5" height="20" rx="1" />
        <rect x="17.5" y="0" width="5" height="20" rx="1" />
      </g>
    </svg>
  );
}
