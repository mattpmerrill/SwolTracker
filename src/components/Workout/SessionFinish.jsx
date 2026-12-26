import { useState } from 'react';
import Button from '../ui/Button';
import SkipDay from './SkipDay';
import { setCountLabel } from '../../utils/sessionView';

/**
 * The end of the list: finish the workout (ember once every set is logged, outlined before), the
 * partial-completion question, and the skip control once something has been logged.
 */
export default function SessionFinish({ ledger, completionPercentage, onToggleComplete, onMarkMissed }) {
  const [confirming, setConfirming] = useState(false);
  const allLogged = ledger.total > 0 && ledger.done === ledger.total;

  const finish = () => {
    if (completionPercentage > 0 && completionPercentage < 100) {
      setConfirming(true);
      return;
    }
    onToggleComplete(true);
  };

  const choose = (fillMissing) => {
    setConfirming(false);
    onToggleComplete(fillMissing);
  };

  return (
    <div className="pt-4">
      {confirming ? (
        <div className="space-y-2" role="group" aria-label="Finish workout">
          <p className="text-base text-chalk">You logged {setCountLabel(ledger)}.</p>
          <Button onClick={() => choose(false)} className="w-full">Finish with what I did</Button>
          <Button onClick={() => choose(true)} className="w-full">I did it all, fill the rest</Button>
          <Button variant="quiet" onClick={() => setConfirming(false)} className="w-full">Keep going</Button>
        </div>
      ) : (
        <Button variant={allLogged ? 'primary' : 'secondary'} onClick={finish} className="w-full">Finish workout</Button>
      )}
      <SkipDay onMarkMissed={onMarkMissed} className="mt-1 text-center" />
    </div>
  );
}
