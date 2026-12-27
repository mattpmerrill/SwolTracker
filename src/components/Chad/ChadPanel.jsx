import { useEffect, useRef, useState } from 'react';
import { ArrowUp, Loader2, RotateCcw } from 'lucide-react';
import Button from '../ui/Button';
import IconButton from '../ui/IconButton';
import { FIELD, FOCUS_RING } from '../ui/styles';
import CoachSheet from '../AgentChat/CoachSheet';
import NoteText from '../AgentChat/NoteText';
import ChadMark from './ChadMark';
import ChadProposalCard from './ChadProposalCard';

const STARTERS = [
  'Which lifts are stalling, and why?',
  "Swap today's first exercise",
  'I only have dumbbells today',
];

/**
 * Chad, the in-app AI coach. A bottom sheet over the app; the chat state lives in
 * useChadChat so closing the sheet does not lose the conversation.
 */
export default function ChadPanel({ messages, pending, loading, onClose, onSend, onDecide, onReset }) {
  const [input, setInput] = useState('');
  const [activeAction, setActiveAction] = useState(null);
  const endRef = useRef(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, pending, loading]);

  const submit = async (raw) => {
    const text = raw.trim();
    if (!text || loading || pending) return;
    setInput('');
    const ok = await onSend(text);
    // The hook rolled the bubble back; give the text back so nothing is retyped.
    if (!ok) setInput((current) => current || text);
  };

  const handleDecide = async (approve) => {
    setActiveAction(approve ? 'apply' : 'reject');
    await onDecide(approve);
    setActiveAction(null);
  };

  const inputDisabled = loading || !!pending;
  const isEmpty = messages.length === 0 && !loading && !pending;

  return (
    <CoachSheet
      label="Chat with Chad"
      title="Chad"
      mark={<ChadMark className="mr-1 w-11 h-11" />}
      description={<><span className="font-semibold text-chad">AI coach.</span> It can be wrong, so check its advice.</>}
      closeLabel="Close Chad"
      onClose={onClose}
      actions={messages.length > 0 && (
        <IconButton label="Start a new chat" onClick={onReset} disabled={loading}>
          <RotateCcw aria-hidden="true" className="w-5 h-5" />
        </IconButton>
      )}
      footer={(
        <form onSubmit={(e) => { e.preventDefault(); submit(input); }} className="flex gap-2">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={pending ? 'Answer the change above first' : 'Ask Chad'}
            maxLength={2000}
            disabled={inputDisabled}
            aria-label="Message Chad"
            className={`${FIELD} flex-1 min-w-0 disabled:opacity-50`}
          />
          {/* While a proposal waits, Apply is the one primary action on screen. */}
          <Button type="submit" variant={pending ? 'secondary' : 'chad'} disabled={!input.trim() || inputDisabled} aria-label="Send message">
            {loading ? <Loader2 aria-hidden="true" className="w-5 h-5 motion-safe:animate-spin" /> : <ArrowUp aria-hidden="true" className="w-5 h-5" />}
          </Button>
        </form>
      )}
    >
      <div className="flex-1 min-h-0 overflow-y-auto px-5 py-5 space-y-5" aria-live="polite">
        {isEmpty ? (
          <div>
            <p className="text-base text-chalk text-pretty">Chad reads your program, maxes and logged sets. Ask anything about your training, or ask for a day to be changed. Nothing changes until you approve it.</p>
            <p className="mt-6 text-sm text-ash">Try asking</p>
            <div className="mt-2 flex flex-col items-start gap-2">
              {STARTERS.map((starter) => (
                <button
                  key={starter}
                  type="button"
                  onClick={() => submit(starter)}
                  className={`min-h-12 rounded-control border border-chad/50 px-4 py-2 text-left text-base text-chalk hover:border-chad hover:bg-raise-2 transition-colors ${FOCUS_RING}`}
                >
                  {starter}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <>
            {messages.map((msg, i) => (msg.role === 'user' ? (
              <div key={i} className="flex justify-end">
                <p className="max-w-[85%] rounded-control bg-raise-2 px-4 py-3 text-base leading-relaxed text-chalk whitespace-pre-wrap break-words">
                  <span className="sr-only">You: </span>
                  {msg.text}
                </p>
              </div>
            ) : (
              <div key={i} className="flex items-start gap-3 pr-2">
                <ChadMark className="mt-0.5 w-7 h-7" />
                <div className="min-w-0 flex-1">
                  <span className="sr-only">Chad: </span>
                  <NoteText text={msg.text} />
                </div>
              </div>
            )))}

            {pending?.proposal && (
              <ChadProposalCard
                proposal={pending.proposal}
                loading={loading}
                activeAction={activeAction}
                onApply={() => handleDecide(true)}
                onReject={() => handleDecide(false)}
              />
            )}

            {loading && (
              <div className="flex items-center gap-3 text-sm text-chad" role="status">
                <ChadMark className="w-7 h-7 motion-safe:animate-pulse" />
                <p>Chad is thinking…</p>
              </div>
            )}
            <div ref={endRef} />
          </>
        )}
      </div>
    </CoachSheet>
  );
}
