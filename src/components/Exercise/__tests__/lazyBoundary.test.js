import { Suspense } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../lib/supabase', () => ({ db: { logError: vi.fn() } }));
const { db } = await import('../../../lib/supabase');
const { Boundary } = await import('../../LazyBoundary');
const { lazyWithBoundary } = await import('../../lazyWithBoundary');

const Part = lazyWithBoundary(() => Promise.resolve({ default: () => null }), 'Maxes');

// No DOM renderer here, so the shape of the tree is what is pinned: a retry that fails again is caught
// only when the Suspense is below the boundary.
it.each([{}, { onClose: () => {} }])('keeps the Suspense inside the boundary', (props) => {
  const element = Part(props);
  expect(element.type).toBe(Boundary);
  expect(element.props.children().type).toBe(Suspense);
});

describe('what the boundary does with what it catches', () => {
  let reportError;
  const catching = (error) => {
    const boundary = new Boundary({ title: 'Maxes', onFailed: vi.fn() });
    boundary.setState = vi.fn();
    boundary.componentDidCatch(error);
    return boundary;
  };

  beforeEach(() => {
    reportError = vi.fn();
    vi.stubGlobal('window', { location: { origin: 'https://app.test' }, reportError });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    db.logError.mockClear();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('saves a render bug and hands it to the window handler that Sentry listens to', () => {
    const bug = new TypeError('x is not a function');
    catching(bug);
    expect(db.logError).toHaveBeenCalledWith('unknown', 'Maxes failed to render', 'error', null, 'LazyBoundary', 'Maxes', expect.any(String), expect.any(Object));
    expect(reportError).toHaveBeenCalledWith(bug);
  });

  it('reports nothing for a part that did not arrive', () => {
    vi.stubGlobal('navigator', { onLine: false });
    catching(new TypeError('Importing a module script failed.'));
    expect(db.logError).not.toHaveBeenCalled();
    expect(reportError).not.toHaveBeenCalled();
  });
});
