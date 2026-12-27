import { createElement, lazy, Suspense } from 'react';
import { Boundary, Loading } from './LazyBoundary';
import { requestedUrl, retryUrl } from './lazyLoad';

/**
 * lazy() that cannot blank the app: a part that does not load says so and can be tried again.
 * Every lazy part of the app is made with this. It brings its own loading state, so the caller adds no
 * Suspense. The result takes the same props as the part; give it an `onClose` and loading and failure
 * are dialogs that close.
 *   title    what the part is called
 */
export function lazyWithBoundary(load, title) {
  let Part = lazy(load);
  let attempt = 0;

  // A rejected lazy() stays rejected, so every failure gets a new one.
  const renew = (error) => {
    const url = requestedUrl(error, window.location.origin);
    attempt += 1;
    Part = lazy(url ? () => import(/* @vite-ignore */ retryUrl(url, attempt)) : load);
  };

  return function LazyPart(props) {
    const { onClose } = props;
    // The Suspense must stay inside the boundary. With one above it, a retry that failed again took
    // the whole app down.
    const part = () => createElement(
      Suspense,
      { fallback: createElement(Loading, { title, onClose }) },
      createElement(Part, props),
    );
    return createElement(Boundary, { title, onClose, onFailed: renew, children: part });
  };
}
