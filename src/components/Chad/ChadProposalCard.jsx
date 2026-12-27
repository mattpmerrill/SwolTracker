import { Check, X, Loader2 } from 'lucide-react';
import Button from '../ui/Button';
import DayDiff from './DayDiff';

/**
 * Chad's proposed edit to one program day. Nothing is saved until Apply.
 */
export default function ChadProposalCard({ proposal, loading, activeAction = null, onApply, onReject }) {
  const { week, day, summary, before, after } = proposal;

  return (
    <div className="border-y border-line py-4">
      <p className="text-base font-semibold text-chalk">
        Week {week}, {day}
      </p>
      {summary && <p className="text-base text-chalk mt-1 leading-relaxed">{summary}</p>}

      <div className="mt-3">
        <DayDiff before={before} after={after} />
      </div>

      <div className="flex gap-2 mt-4">
        <Button variant="primary" onClick={onApply} disabled={loading} className="flex-1">
          {loading && activeAction === 'apply' ? <Loader2 aria-hidden="true" className="w-4 h-4 motion-safe:animate-spin" /> : <Check aria-hidden="true" className="w-4 h-4" />}
          Apply
        </Button>
        <Button onClick={onReject} disabled={loading} className="flex-1">
          {loading && activeAction === 'reject' ? <Loader2 aria-hidden="true" className="w-4 h-4 motion-safe:animate-spin" /> : <X aria-hidden="true" className="w-4 h-4" />}
          Nah
        </Button>
      </div>
    </div>
  );
}
