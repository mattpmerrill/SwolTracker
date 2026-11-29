import { PRIMARY_BUTTON, SCREEN_HEADING, SECONDARY_BUTTON } from './styles';

/**
 * A question that takes the dialog's place, so there is only ever one dialog on screen and focus has one
 * obvious place to start. Used for "Discard this program?" and the two save confirmations.
 */
export default function QuestionScreen({ title, body, lines = [], confirmLabel, cancelLabel, onConfirm, onCancel, headingRef, testId }) {
  return (
    <div className="space-y-6" data-testid={testId}>
      <div>
        <h2 ref={headingRef} tabIndex={-1} className={SCREEN_HEADING}>{title}</h2>
        {body && <p className="mt-2 text-base text-zinc-100">{body}</p>}
        {lines.length > 0 && (
          <ul className="mt-3 space-y-2">
            {lines.map((line) => <li key={line} className="text-sm text-zinc-200">{line}</li>)}
          </ul>
        )}
      </div>
      <div className="space-y-2">
        <button type="button" data-testid="builder-confirm" onClick={onConfirm} className={PRIMARY_BUTTON}>{confirmLabel}</button>
        <button type="button" data-testid="builder-cancel" onClick={onCancel} className={`${SECONDARY_BUTTON} w-full`}>{cancelLabel}</button>
      </div>
    </div>
  );
}
