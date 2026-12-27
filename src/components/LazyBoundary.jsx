import { Component, useId } from 'react';
import { createPortal } from 'react-dom';
import Button from './ui/Button';
import Spinner from './ui/Spinner';
import { useDialog } from './Exercise/useDialog';
import { diagnose, loadFailure, reportFailure } from './lazyLoad';
import { db } from '../lib/supabase';

/** An overlay when there is something to close, otherwise a block where the screen would be. */
function Notice({ title, onClose, children }) {
  return onClose ? <Dialog title={title} onClose={onClose}>{children}</Dialog> : (
    <div className="flex flex-col items-center gap-4 px-5 py-16 text-center">{children}</div>
  );
}

function Dialog({ title, onClose, children }) {
  const titleId = useId();
  const ref = useDialog(onClose);
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-ground/90 p-5">
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="flex w-full max-w-sm flex-col items-center gap-4 rounded-sheet border border-line bg-raise p-5 text-center text-chalk outline-none"
      >
        <h2 id={titleId} className="text-xl font-semibold">{title}</h2>
        {children}
        <Button className="w-full" onClick={onClose}>Close</Button>
      </div>
    </div>,
    document.body,
  );
}

export function Loading({ title, onClose }) {
  return (
    <Notice title={title} onClose={onClose}>
      <Spinner label={`Loading ${title}`} className="w-8 h-8 text-ash" />
    </Notice>
  );
}

export class Boundary extends Component {
  state = { error: null, chunk: null, retries: 0 };

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error) {
    const { title, onFailed } = this.props;
    const bug = reportFailure(error, { db, component: 'LazyBoundary', operation: title, message: `${title} failed to render` });
    // React keeps a caught error away from the window's handler, which is what Sentry listens to.
    if (bug) window.reportError?.(error);
    onFailed(error);
    diagnose(error, window.location.origin).then((chunk) => this.setState({ chunk }));
  }

  retry = () => this.setState(({ retries }) => ({ error: null, chunk: null, retries: retries + 1 }));

  render() {
    const { title, onClose, children } = this.props;
    const { error, chunk, retries } = this.state;
    if (!error) return children();
    if (!chunk) return <Loading title={title} onClose={onClose} />;
    const said = loadFailure({ chunk, retries });
    return (
      <Notice title={title} onClose={onClose}>
        <p role="alert" className="text-base text-ash text-pretty">{said.text}</p>
        {said.retry && <Button variant="primary" className="w-full" onClick={this.retry}>Try again</Button>}
        {said.reload && (
          <Button variant={said.retry ? 'secondary' : 'primary'} className="w-full" onClick={() => window.location.reload()}>
            Reload the app
          </Button>
        )}
      </Notice>
    );
  }
}
