import { diffDayExercises } from '../../utils/chadProposal';
import { markChangedRows } from '../../utils/dayDiffView';

// Each kind of change has a sign, a word and a weight, so none of them depends on colour.
const STATUS = {
  added: { sign: '+', word: 'Added', name: 'font-semibold text-chalk' },
  removed: { sign: '−', word: 'Removed', name: 'text-ash line-through' },
  changed: { sign: '~', word: 'Changed', name: 'font-semibold text-chalk' },
  same: { sign: '', word: '', name: 'text-ash' },
};

function ExerciseList({ title, rows, emptyText, after }) {
  return (
    <div className="min-w-0">
      <p className="pb-1 mb-1 border-b border-line text-sm font-semibold text-chalk">{title}</p>
      {rows.length === 0 ? (
        <p className="text-sm text-ash">{emptyText}</p>
      ) : (
        <ul className="space-y-2">
          {rows.map((row, i) => {
            const status = STATUS[row.status];
            return (
              <li key={`${row.name}-${i}`} className="flex gap-1.5 text-sm leading-snug">
                <span aria-hidden="true" className="w-3 shrink-0 font-semibold text-chalk">{status.sign}</span>
                <span className="min-w-0">
                  {status.word && <span className="sr-only">{status.word}: </span>}
                  <span className={`break-words ${status.name}`}>{row.name}</span>
                  {row.detail && (
                    <span className={`block type-figure ${after && row.status !== 'same' ? 'text-chalk' : 'text-ash'}`}>{row.detail}</span>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/**
 * Before and After columns for one program day. Shared by the chat proposal and the check-in card,
 * so a change reads the same wherever Chad proposes it.
 */
export default function DayDiff({ before, after }) {
  const diff = markChangedRows(diffDayExercises(before, after));
  return (
    <div className="grid grid-cols-2 gap-4">
      <ExerciseList title="Before" rows={diff.before} emptyText="Rest day" />
      <ExerciseList title="After" rows={diff.after} emptyText="Empty" after />
    </div>
  );
}
