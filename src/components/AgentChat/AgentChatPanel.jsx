import { useEffect, useState } from 'react';
import { Send, Loader2, Trash2 } from 'lucide-react';
import Button from '../ui/Button';
import IconButton from '../ui/IconButton';
import { FIELD } from '../ui/styles';
import { describeNoteTime } from '../../utils/noteText';
import CoachSheet from './CoachSheet';
import NoteText from './NoteText';

const NOTE_LABELS = { weekly_review: 'Weekly review', program_update: 'Program update' };

function Changes({ changes }) {
  return (
    <ul className="mt-3 border-t border-line">
      {changes.map((change, i) => (
        <li key={i} className="py-2 border-b border-line text-sm break-words">
          <span className="font-semibold text-chalk">{change.exercise}</span>
          <span className="text-ash"> {change.field}: </span>
          <span className="sr-only">was </span>
          <del className="text-ash">{change.old}</del>
          <span aria-hidden="true" className="text-ash"> &rarr; </span>
          <span className="sr-only">, now </span>
          <ins className="no-underline font-semibold text-chalk">{change.new}</ins>
        </li>
      ))}
    </ul>
  );
}

/**
 * Coach Board — shared async notes between user and their AI coach
 */
export default function AgentChatPanel({
  isOpen,
  messages,
  loading,
  input,
  sending = false,
  chatEndRef,
  onClose,
  onInputChange,
  onSend,
  onDelete,
}) {
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  // Auto-scroll on new messages
  useEffect(() => {
    if (isOpen && chatEndRef?.current) {
      chatEndRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, isOpen]);

  if (!isOpen) return null;

  const renderMessage = (msg) => {
    const isUser = msg.role === 'user';
    const when = msg._optimistic ? 'Sending...' : describeNoteTime(msg.message_created_at);
    const label = !isUser ? NOTE_LABELS[msg.message_type] : null;

    if (!isUser) {
      return (
        <article key={msg.id} className={`pr-2 ${msg._optimistic ? 'opacity-70' : ''}`}>
          <p className="mb-2 text-sm text-ash">
            <span className="font-semibold text-chalk">{label ?? 'Coach'}</span>
            <span className="ml-2">{when}</span>
          </p>
          <NoteText text={msg.content} />
          {Array.isArray(msg.metadata?.changes) && <Changes changes={msg.metadata.changes} />}
        </article>
      );
    }

    return (
      <div key={msg.id} className={`flex flex-col items-end ${msg._optimistic ? 'opacity-70' : ''}`}>
        <div className="max-w-[85%] rounded-control bg-raise-2 px-4 py-3">
          <NoteText text={msg.content} />
        </div>
        <div className="flex flex-wrap items-center justify-end gap-x-2 text-sm text-ash">
          <span className="py-1">
            <span className="sr-only">You, </span>
            {when}
          </span>
          {!msg._optimistic && (confirmDeleteId === msg.id ? (
            <span className="flex items-center">
              <Button variant="danger" onClick={() => { onDelete(msg.id); setConfirmDeleteId(null); }}>Delete</Button>
              <Button variant="quiet" onClick={() => setConfirmDeleteId(null)}>Cancel</Button>
            </span>
          ) : (
            <IconButton label="Delete note" onClick={() => setConfirmDeleteId(msg.id)}>
              <Trash2 aria-hidden="true" className="w-4 h-4" />
            </IconButton>
          ))}
        </div>
      </div>
    );
  };

  return (
    <CoachSheet
      label="Coach Board"
      title="Coach Board"
      description="Your own connected agent leaves reviews and notes here, and answers later."
      closeLabel="Close Coach Board"
      onClose={onClose}
      footer={(
        <div className="flex gap-2">
          <input
            type="text"
            value={input}
            onChange={(e) => onInputChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                onSend();
              }
            }}
            placeholder="Note for your coach"
            aria-label="Note for your coach"
            maxLength={5000}
            disabled={sending}
            className={`${FIELD} flex-1 min-w-0 disabled:opacity-50`}
          />
          <Button variant="primary" aria-label="Send note" onClick={() => onSend()} disabled={!input.trim() || sending}>
            {sending ? <Loader2 aria-hidden="true" className="w-5 h-5 motion-safe:animate-spin" /> : <Send aria-hidden="true" className="w-5 h-5" />}
          </Button>
        </div>
      )}
    >
      <div className="flex-1 min-h-0 overflow-y-auto px-5 py-5 space-y-6">
        {loading ? (
          <div className="flex items-center justify-center h-full" role="status" aria-label="Loading notes">
            <Loader2 aria-hidden="true" className="w-6 h-6 text-ash motion-safe:animate-spin" />
          </div>
        ) : messages.length === 0 ? (
          <div>
            <p className="text-base font-semibold text-chalk">No notes yet</p>
            <p className="mt-1 text-base text-ash">Your coach will post weekly reviews here. You can also leave notes, questions, or feedback.</p>
          </div>
        ) : (
          <>
            {messages.map(renderMessage)}
            <div ref={chatEndRef} />
          </>
        )}
      </div>
    </CoachSheet>
  );
}
