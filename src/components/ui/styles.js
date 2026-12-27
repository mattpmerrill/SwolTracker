// Class strings for the few controls every screen shares, so they look, size and focus the same.
// Links and non-button elements use these directly; buttons use Button.jsx.

export const FOCUS_RING = 'outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-chalk';

const BUTTON_BASE = `inline-flex items-center justify-center gap-2 min-h-12 px-5 rounded-control text-base font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS_RING}`;

/** primary: the one thing to do on this view, at most one at a time. chad: sending to the AI coach. */
export const BUTTON = {
  primary: `${BUTTON_BASE} bg-ember text-ember-ink hover:bg-orange-400`,
  chad: `${BUTTON_BASE} bg-chad text-chad-ink hover:bg-chalk`,
  secondary: `${BUTTON_BASE} border border-edge text-chalk hover:bg-raise-2`,
  quiet: `${BUTTON_BASE} text-ash hover:text-chalk hover:bg-raise-2`,
  danger: `${BUTTON_BASE} text-stop hover:bg-raise-2`,
};

export const FIELD = `w-full min-h-12 rounded-control border border-edge bg-ground px-3 text-base text-chalk placeholder:text-ash ${FOCUS_RING}`;
