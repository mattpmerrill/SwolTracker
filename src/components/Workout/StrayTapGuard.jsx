import { pressOf } from '../../utils/sessionView';

/**
 * Controls below the session that move up under the finger when the day's last card closes. The
 * second tap of a double tap on a log button is dropped before it reaches them, so it cannot open the
 * Coach Board (which marks its messages read) or Chad. The keyboard passes, and so does any tap that
 * follows a scroll or a move elsewhere (isStrayEntryTap).
 */
export default function StrayTapGuard({ admitTap, children }) {
  const onClickCapture = (event) => {
    if (admitTap(pressOf(event))) return;
    event.preventDefault();
    event.stopPropagation();
  };
  return <div onClickCapture={onClickCapture}>{children}</div>;
}
