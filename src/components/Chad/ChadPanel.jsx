import { useEffect, useRef, useState } from 'react';
import { Send, Loader2, RotateCcw, ChevronRight } from 'lucide-react';
import Button from '../ui/Button';
import IconButton from '../ui/IconButton';
import { FIELD, FOCUS_RING } from '../ui/styles';
import CoachSheet from '../AgentChat/CoachSheet';
import NoteText from '../AgentChat/NoteText';
import ChadProposalCard from './ChadProposalCard';

const STARTERS = [
  "How's my training trending?",
  "Swap today's first exercise",
  'I only have dumbbells today',
];

/**
 * Chad, the in-app coach. A bottom sheet over the app; the chat state lives in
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
      description="Answers now, inside the app, and can propose edits you approve."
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
          <Button type="submit" variant={pending ? 'secondary' : 'primary'} disabled={!input.trim() || inputDisabled} aria-label="Send message">
            {loading ? <Loader2 aria-hidden="true" className="w-5 h-5 motion-safe:animate-spin" /> : <Send aria-hidden="true" className="w-5 h-5" />}
          </Button>
        </form>
      )}
    >
      <div className="flex-1 min-h-0 overflow-y-auto px-5 py-5 space-y-5" aria-live="polite">
        {isEmpty ? (
          <div>
            <p className="text-base text-ash">Ask about your training, or have Chad change a day. Nothing changes until you approve it.</p>
            <div className="mt-4 border-t border-line">
              {STARTERS.map((starter) => (
                <button
                  key={starter}
                  type="button"
                  onClick={() => submit(starter)}
                  className={`w-full min-h-14 flex items-center justify-between gap-3 text-left text-base text-chalk border-b border-line hover:bg-raise-2 transition-colors ${FOCUS_RING}`}
                >
                  {starter}
                  <ChevronRight aria-hidden="true" className="w-5 h-5 shrink-0 text-ash" />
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
              <div key={i} className="pr-2">
                <span className="sr-only">Chad: </span>
                <NoteText text={msg.text} />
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
              <div className="flex items-center gap-2 text-sm text-ash" role="status">
                <Loader2 aria-hidden="true" className="w-4 h-4 motion-safe:animate-spin" />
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
