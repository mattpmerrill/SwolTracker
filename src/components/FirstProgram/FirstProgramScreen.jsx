import { useEffect, useRef } from 'react';
import { Bot, Loader2, PenLine } from 'lucide-react';
import { FOCUS_RING, PRIMARY_BUTTON, QUIET_BUTTON, SCREEN_HEADING, SECONDARY_BLOCK } from '../Program/builder/styles';

// Two ways to get a program. Order comes from the hook: an agent finish puts the agent first.
const CHOICES = {
  write: {
    label: 'Write my program now',
    hint: 'About a minute or two. You read it before it is saved.',
    Icon: PenLine,
  },
  agent: {
    label: 'My AI agent is writing it',
    hint: 'Keep this open. Your program appears here when your agent saves it.',
    Icon: Bot,
  },
};

function Choose({ choices, onWrite, onAgent, onLater, headingRef }) {
  const handlers = { write: (event) => onWrite(event.currentTarget), agent: onAgent };
  return (
    <>
      <h1 ref={headingRef} tabIndex={-1} className={`${SCREEN_HEADING} text-2xl`}>Let&apos;s get your first program</h1>
      <p className="mt-2 text-base text-zinc-300">
        You are signed up, but you do not have a program yet. Choose how you want to get one.
      </p>
      <div className="mt-6 space-y-4">
        {choices.map((key, index) => {
          const { label, hint, Icon } = CHOICES[key];
          return (
            <div key={key}>
              <button
                type="button"
                onClick={handlers[key]}
                className={`${index === 0 ? PRIMARY_BUTTON : SECONDARY_BLOCK} flex items-center justify-center gap-2`}
              >
                <Icon aria-hidden="true" className="w-5 h-5" />
                {label}
              </button>
              <p className="mt-1.5 text-center text-sm text-zinc-300">{hint}</p>
            </div>
          );
        })}
      </div>
      <div className="mt-6 text-center">
        <button type="button" onClick={onLater} className={QUIET_BUTTON}>I&apos;ll do this later</button>
      </div>
    </>
  );
}

function Waiting({ checking, failed, onCheckNow, onBack, onWrite, onLater, headingRef }) {
  return (
    <>
      <h1 ref={headingRef} tabIndex={-1} className={`${SCREEN_HEADING} text-2xl`}>Waiting for your agent</h1>
      <p className="mt-2 text-base text-zinc-300">
        Ask your agent to write and save your first program. This page checks every 20 seconds and whenever you come back
        to it, and it closes by itself once the program is there.
      </p>
      <p className="mt-2 text-sm text-zinc-400">
        No agent connected yet? The setup steps are in Settings.
      </p>
      <p
        role="status"
        className={`mt-5 flex items-center gap-2 text-sm ${failed ? 'text-amber-300' : 'text-zinc-300'}`}
      >
        {checking && <Loader2 aria-hidden="true" className="w-4 h-4 motion-safe:animate-spin text-orange-400" />}
        {failed
          ? 'Could not check just now. Still trying.'
          : checking ? 'Checking for your program...' : 'Nothing saved yet.'}
      </p>
      <div className="mt-6 space-y-3">
        <button type="button" onClick={onCheckNow} disabled={checking} className={`${PRIMARY_BUTTON}`}>
          Check now
        </button>
        <button type="button" onClick={(event) => onWrite(event.currentTarget)} className={SECONDARY_BLOCK}>
          Write it myself instead
        </button>
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
        <button type="button" onClick={onBack} className={QUIET_BUTTON}>Back</button>
        <button type="button" onClick={onLater} className={QUIET_BUTTON}>I&apos;ll do this later</button>
      </div>
    </>
  );
}

/**
 * Shown instead of the app for someone who is set up but has no program (see lib/firstProgram.js).
 * It is a prompt, not a wall: "I'll do this later" always leads on to the app. Everything it shows
 * and does comes from useFirstProgram.
 */
export default function FirstProgramScreen({ firstProgram }) {
  const { view, choices, checking, failed, writeNow, waitForAgent, backToChoices, checkNow, dismiss } = firstProgram;
  const headingRef = useRef(null);

  // Each view starts at its heading, so a keyboard or a screen reader follows the change.
  useEffect(() => {
    headingRef.current?.focus();
  }, [view]);

  return (
    <section aria-label="Your first program" data-testid="first-program" className="mx-auto w-full max-w-md py-6">
      <div className={`rounded-3xl border border-zinc-800 bg-zinc-900/60 p-6 ${FOCUS_RING.split(' ')[0]}`}>
        {view === 'waiting' ? (
          <Waiting
            checking={checking}
            failed={failed}
            onCheckNow={checkNow}
            onBack={backToChoices}
            onWrite={writeNow}
            onLater={dismiss}
            headingRef={headingRef}
          />
        ) : (
          <Choose choices={choices} onWrite={writeNow} onAgent={waitForAgent} onLater={dismiss} headingRef={headingRef} />
        )}
      </div>
    </section>
  );
}
