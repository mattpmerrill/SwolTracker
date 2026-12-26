import { Loader2 } from 'lucide-react';

/** Loading is a state, so it gets the one icon; the label is for screen readers. */
export default function Spinner({ label = 'Loading', className = 'w-6 h-6' }) {
  return (
    <span role="status" className="inline-flex">
      <Loader2 aria-hidden="true" className={`animate-spin motion-reduce:animate-none ${className}`} />
      <span className="sr-only">{label}</span>
    </span>
  );
}
