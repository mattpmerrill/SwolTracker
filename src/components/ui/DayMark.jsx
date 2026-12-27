/**
 * A training day's state, drawn the same in the day strip and the program overview. Shape tells the
 * states apart; colour only repeats it. `onChalk` is for a mark on the selected day's chalk fill.
 */
export default function DayMark({ state, onChalk = false, className = 'w-4 h-4' }) {
  const done = onChalk ? 'done-deep' : 'done';
  const fill = { done: 'fill-done', 'done-deep': 'fill-done-deep' }[done];
  const stroke = { done: 'stroke-done', 'done-deep': 'stroke-done-deep' }[done];
  const warn = onChalk ? 'stroke-ground' : 'stroke-warn';
  if (state === 'rest') return <span className="w-1.5 h-1.5 rounded-full bg-ash" />;
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" data-mark={state} className={className}>
      {state === 'done' && (
        <>
          <circle cx="8" cy="8" r="7.5" className={fill} />
          <path d="M4.6 8.3 7 10.7l4.5-5" className={`fill-none ${onChalk ? 'stroke-chalk' : 'stroke-done-ink'}`} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </>
      )}
      {state === 'partial' && (
        <>
          <circle cx="8" cy="8" r="6.25" className={`fill-none ${stroke}`} strokeWidth="1.5" />
          <path d="M1.75 8a6.25 6.25 0 0 0 12.5 0Z" className={fill} />
        </>
      )}
      {state === 'unlogged' && <path d="M8 1.5 14.5 8 8 14.5 1.5 8Z" className={`fill-none ${warn}`} strokeWidth="1.75" strokeLinejoin="round" />}
      {state === 'missed' && <path d="M3.5 3.5l9 9M12.5 3.5l-9 9" className={warn} strokeWidth="2.25" strokeLinecap="round" />}
      {state === 'planned' && <circle cx="8" cy="8" r="6.25" className="fill-none stroke-edge" strokeWidth="1.5" />}
    </svg>
  );
}
