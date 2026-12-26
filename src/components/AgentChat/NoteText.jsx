import { parseNote, splitBold } from '../../utils/noteText';

function Inline({ text }) {
  return splitBold(text).map((part, i) => (part.bold
    ? <strong key={i} className="font-semibold">{part.text}</strong>
    : <span key={i}>{part.text}</span>));
}

/** A note or reply as readable text: paragraphs and simple lists, rendered as text nodes only. */
export default function NoteText({ text }) {
  return (
    <div className="space-y-3 text-base leading-relaxed text-chalk break-words max-w-[65ch]">
      {parseNote(text).map((block, i) => {
        if (block.type === 'heading') {
          return <p key={i} className="font-semibold"><Inline text={block.text} /></p>;
        }
        if (block.type === 'list') {
          const List = block.ordered ? 'ol' : 'ul';
          return (
            <List key={i} start={block.ordered ? block.start : undefined} className={`space-y-1 pl-5 marker:text-ash ${block.ordered ? 'list-decimal' : 'list-disc'}`}>
              {block.items.map((item, j) => <li key={j}><Inline text={item} /></li>)}
            </List>
          );
        }
        return (
          <p key={i}>
            {block.lines.map((line, j) => (
              <span key={j}>
                {j > 0 && <br />}
                <Inline text={line} />
              </span>
            ))}
          </p>
        );
      })}
    </div>
  );
}
