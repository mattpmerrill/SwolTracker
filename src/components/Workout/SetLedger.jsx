const TICK = { done: 'bg-chalk', next: 'bg-ember', todo: 'bg-raise-2' };

/** The session drawn as sets: decoration for the "2 of 17 sets" text above it. */
export default function SetLedger({ ledger }) {
  if (!ledger.total) return null;
  if (ledger.merged) {
    return (
      <div aria-hidden="true" data-testid="set-ledger" className="mt-3.5 h-[5px] bg-raise-2">
        <div className="h-full bg-chalk" style={{ width: `${Math.round(ledger.fraction * 100)}%` }} />
      </div>
    );
  }
  return (
    <div aria-hidden="true" data-testid="set-ledger" className="mt-3.5 flex gap-[9px]">
      {ledger.groups.map((group) => (
        <span key={group.index} className="flex gap-0.5 min-w-0" style={{ flex: group.ticks.length }}>
          {group.ticks.map((state, i) => <i key={i} className={`flex-1 h-[5px] rounded-[1px] ${TICK[state]}`} />)}
        </span>
      ))}
    </div>
  );
}
