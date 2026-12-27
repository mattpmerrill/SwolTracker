import { useEffect, useRef, useState } from 'react';
import Button from '../ui/Button';
import SkipDay from './SkipDay';
import { pressOf, setCountLabel } from '../../utils/sessionView';

/**
 * The end of the list: finish the workout (ember once every set is logged, outlined before), the
 * partial-completion question, and the skip control once something (but not everything) is logged.
 */
export default function SessionFinish({ ledger, completionPercentage, onToggleComplete, onMarkMissed, admitTap = () => true }) {
  const [confirming, setConfirming] = useState(false);
  const allLogged = ledger.total > 0 && ledger.done === ledger.total;
  const questionRef = useRef(null);

  // The question is taller than the button it replaces, so it could open behind the tab bar.
  useEffect(() => {
    if (confirming) questionRef.current?.scrollIntoView({ block: 'nearest' });
  }, [confirming]);

  const finish = (event) => {
    if (!admitTap(pressOf(event))) return;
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
        <div ref={questionRef} className="space-y-2 scroll-mb-40" role="group" aria-label="Finish workout">
          <p className="text-base text-chalk">You logged {setCountLabel(ledger)}.</p>
          <Button onClick={() => choose(false)} className="w-full">Finish with what I did</Button>
          <Button onClick={() => choose(true)} className="w-full">I did it all, fill the rest</Button>
          <Button variant="quiet" onClick={() => setConfirming(false)} className="w-full">Keep going</Button>
        </div>
      ) : (
        <Button variant={allLogged ? 'primary' : 'secondary'} onClick={finish} className="w-full">Finish workout</Button>
      )}
      {!allLogged && (
        <div className="mt-1 flex flex-wrap justify-center text-center">
          <SkipDay onMarkMissed={onMarkMissed} />
        </div>
      )}
    </div>
  );
}
