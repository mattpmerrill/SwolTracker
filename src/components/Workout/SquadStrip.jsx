import { Check, Minus } from 'lucide-react';

/**
 * One-line gym status on Today. Data is already in completions / missed maps.
 */
const STATUS = {
  done: { label: 'done', className: 'text-chalk', Icon: Check },
  skipped: { label: 'skipped', className: 'text-warn', Icon: Minus },
  due: { label: 'due', className: 'text-ash', Icon: null },
};

export default function SquadStrip({ people, dayLabel }) {
  if (!people?.length) return null;

  return (
    <div className="mb-4 text-sm">
      <p className="text-ash">Squad{dayLabel ? `, ${dayLabel}` : ''}</p>
      <ul className="flex flex-wrap gap-x-4 gap-y-1">
        {people.map((person) => {
          const tone = STATUS[person.status] || STATUS.due;
          return (
            <li key={person.id} className={`flex items-center gap-1 min-w-0 ${tone.className}`}>
              {tone.Icon && <tone.Icon aria-hidden="true" className="w-4 h-4 shrink-0" />}
              <span className="font-semibold truncate max-w-[9rem]">{person.name}</span>
              <span>{tone.label}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
