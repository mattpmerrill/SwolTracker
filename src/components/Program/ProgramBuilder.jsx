import { useEffect, useRef } from 'react';
import { Loader2, X } from 'lucide-react';
import { useProgramBuilder } from '../../hooks/useProgramBuilder';
import { setupTitle } from '../../lib/programBuilderFlow';
import { describeDiscard, PHASE } from '../../lib/programBuilderState';
import { MEMBER_NEXT_PROGRAM_NOTE } from '../../lib/programWrapUp';
import SetupScreen from './builder/SetupScreen';
import PreviewScreen from './builder/PreviewScreen';
import QuestionScreen from './builder/QuestionScreen';
import { CancelledScreen, FailedScreen, GeneratingScreen } from './builder/RunScreens';
import { FOCUS_RING, PRIMARY_BUTTON, SCREEN_HEADING } from './builder/styles';

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

/**
 * The dialog around every screen of the builder: labelled, Escape asks to close, Tab stays inside,
 * the page behind does not scroll. Focus starts on the heading of whichever screen is showing and
 * moves to the new heading when the screen changes, so a screen reader and a keyboard follow the flow.
 */
function Frame({ label, screenKey, onEscape, onClose, closeDisabled, children, headingRef }) {
  const dialogRef = useRef(null);
  const onEscapeRef = useRef(onEscape);
  onEscapeRef.current = onEscape;

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onEscapeRef.current();
        return;
      }
      if (event.key !== 'Tab' || !dialogRef.current) return;
      const items = [...dialogRef.current.querySelectorAll(FOCUSABLE)];
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && (document.activeElement === first || !dialogRef.current.contains(document.activeElement))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (document.activeElement === last || !dialogRef.current.contains(document.activeElement))) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, []);

  useEffect(() => {
    headingRef?.current?.focus();
  }, [screenKey, headingRef]);

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" aria-hidden="true" onClick={closeDisabled ? undefined : onClose} />
      <div
        ref={dialogRef}
        data-testid="program-builder"
        role="dialog"
        aria-modal="true"
        aria-label={label}
        className="relative flex flex-col w-full max-w-lg sm:max-w-2xl max-h-[94dvh] bg-zinc-900 rounded-t-3xl sm:rounded-3xl border border-zinc-700/50 shadow-2xl"
      >
        <div className="flex justify-end px-3 pt-3 shrink-0">
          <button
            type="button"
            onClick={onClose}
            disabled={closeDisabled}
            aria-label="Close"
            className={`p-2.5 rounded-xl text-zinc-400 hover:text-white hover:bg-zinc-800 disabled:opacity-40 transition-colors ${FOCUS_RING}`}
          >
            <X aria-hidden="true" className="w-5 h-5" />
          </button>
        </div>
        {/* Room at the bottom for the home-indicator inset, so the last button can scroll clear of it. */}
        <div className="flex-1 min-h-0 overflow-y-auto px-5 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))]">{children}</div>
      </div>
    </div>
  );
}

function MemberNote({ onClose }) {
  const headingRef = useRef(null);
  return (
    <Frame label="Plan your next program" screenKey="member" onEscape={onClose} onClose={onClose} headingRef={headingRef}>
      <div className="space-y-6">
        <h2 ref={headingRef} tabIndex={-1} className={SCREEN_HEADING}>Plan your next program</h2>
        <p className="text-base text-zinc-100">{MEMBER_NEXT_PROGRAM_NOTE}</p>
        <button type="button" onClick={onClose} className={PRIMARY_BUTTON}>Close</button>
      </div>
    </Frame>
  );
}

function Saving({ headingRef }) {
  return (
    <div className="space-y-4" role="status">
      <h2 ref={headingRef} tabIndex={-1} className={SCREEN_HEADING}>Saving your program</h2>
      <p className="flex items-center gap-2 text-sm text-zinc-300">
        <Loader2 aria-hidden="true" className="w-5 h-5 motion-safe:animate-spin text-orange-400" />
        This takes a moment.
      </p>
    </div>
  );
}

function Flow({ onClose, onOpenProfile, ...props }) {
  const builder = useProgramBuilder(props);
  const { state, actions, target } = builder;
  const headingRef = useRef(null);
  const afterRef = useRef(null);

  // Saved: the app already shows the program and the toast; the builder has nothing left to say.
  useEffect(() => {
    if (state.phase === PHASE.SAVED) onClose();
  }, [state.phase, onClose]);

  // Closing with something to lose asks first. `after` runs once the lifter has answered "Discard".
  const requestClose = (after = null) => {
    if (!builder.closable) return;
    if (builder.discardNeeded) {
      afterRef.current = after;
      actions.askDiscard();
      return;
    }
    onClose();
    after?.();
  };
  const discard = () => {
    actions.stop();
    onClose();
    afterRef.current?.();
    afterRef.current = null;
  };

  const escape = () => {
    if (state.askDiscard) actions.keepEditing();
    else if (state.confirm) actions.cancelConfirm();
    else requestClose();
  };

  let screen;
  let screenKey = state.phase;
  if (state.askDiscard) {
    const words = describeDiscard(state);
    screenKey = 'discard';
    screen = (
      <QuestionScreen
        testId="builder-discard"
        title={words.title}
        body={words.body}
        confirmLabel={words.discard}
        cancelLabel={words.keep}
        onConfirm={discard}
        onCancel={actions.keepEditing}
        headingRef={headingRef}
      />
    );
  } else if (state.confirm) {
    const step = state.confirm.steps[state.confirm.index];
    const last = state.confirm.index === state.confirm.steps.length - 1;
    screenKey = `confirm-${state.confirm.index}`;
    screen = step === 'replace' ? (
      <QuestionScreen
        testId="builder-confirm-replace"
        title="Replace what is planned?"
        body={`${state.program.name} will cover ${target.dateRange}.`}
        lines={target.replaceLines}
        confirmLabel={last ? 'Save program' : 'Continue'}
        cancelLabel="Go back"
        onConfirm={actions.confirmStep}
        onCancel={actions.cancelConfirm}
        headingRef={headingRef}
      />
    ) : (
      <QuestionScreen
        testId="builder-confirm-logged"
        title="Your logged workouts will not line up"
        body={target.loggedLine}
        confirmLabel="Save anyway"
        cancelLabel="Go back"
        onConfirm={actions.confirmStep}
        onCancel={actions.cancelConfirm}
        headingRef={headingRef}
      />
    );
  } else if (state.phase === PHASE.SETUP) {
    screen = <SetupScreen builder={builder} programStartDate={props.programStartDate} headingRef={headingRef} onOpenProfile={() => requestClose(onOpenProfile)} />;
  } else if (state.phase === PHASE.GENERATING) {
    screen = <GeneratingScreen state={state} actions={actions} headingRef={headingRef} />;
  } else if (state.phase === PHASE.PREVIEW) {
    // A new run is a new preview: the selected week tab starts over.
    screen = <PreviewScreen key={state.runId} builder={builder} headingRef={headingRef} />;
  } else if (state.phase === PHASE.SAVING || state.phase === PHASE.SAVED) {
    screen = <Saving headingRef={headingRef} />;
  } else if (state.phase === PHASE.FAILED) {
    screen = <FailedScreen state={state} actions={actions} onClose={() => requestClose()} headingRef={headingRef} />;
  } else {
    screen = <CancelledScreen actions={actions} headingRef={headingRef} />;
  }

  return (
    <Frame
      label={setupTitle(state.brief)}
      screenKey={screenKey}
      onEscape={escape}
      onClose={() => requestClose()}
      closeDisabled={!builder.closable}
      headingRef={headingRef}
    >
      {screen}
    </Frame>
  );
}

/**
 * The next-program builder: choose what comes next, watch it written, read it, save it. Loaded the
 * first time it opens (ProgramBuilderHost); the engine and every screen come with this chunk.
 */
export default function ProgramBuilder({ groupRole, onClose, ...props }) {
  // The server refuses a member's save; the form would only lead to a refusal after the model has been paid for.
  if (groupRole === 'member') return <MemberNote onClose={onClose} />;
  return <Flow onClose={onClose} {...props} />;
}
