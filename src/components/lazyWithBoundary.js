import { createElement, lazy, Suspense } from 'react';
import { Boundary, Loading } from './LazyBoundary';
import { chunkUrl, retryUrl } from './lazyLoad';

/**
 * lazy() that cannot blank the app: a part that does not load says so and can be tried again.
 * Every lazy part of the app is made with this. The result takes the same props as the part; give it
 * an `onClose` and the failure is a dialog that closes.
 *   title    what the part is called
 *   waiting  true to show a loading dialog of its own, where the caller has no Suspense
 */
export function lazyWithBoundary(load, title, { waiting = false } = {}) {
  let Part = lazy(load);
  let attempt = 0;

  // A rejected lazy() stays rejected, so every failure gets a new one.
  const renew = (error) => {
    const url = chunkUrl(error, window.location.origin);
    attempt += 1;
    Part = lazy(url ? () => import(/* @vite-ignore */ retryUrl(url, attempt)) : load);
  };

  return function LazyPart(props) {
    const { onClose } = props;
    const part = () => {
      const element = createElement(Part, props);
      return waiting ? createElement(Suspense, { fallback: createElement(Loading, { title, onClose }) }, element) : element;
    };
    return createElement(Boundary, { title, onClose, onFailed: renew, children: part });
  };
}
