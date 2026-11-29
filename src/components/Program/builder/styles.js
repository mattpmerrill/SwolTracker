// Class strings shared by the builder's screens, so the buttons look and focus the same everywhere.

export const FOCUS_RING = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-orange-400'

export const PRIMARY_BUTTON = `w-full min-h-12 rounded-xl bg-gradient-to-r from-orange-700 to-red-700 px-4 text-base font-semibold text-white hover:opacity-90 transition-opacity disabled:opacity-50 disabled:grayscale disabled:cursor-not-allowed ${FOCUS_RING}`

export const SECONDARY_BUTTON = `min-h-11 rounded-xl border border-zinc-500 bg-zinc-800/60 px-4 text-sm font-semibold text-zinc-100 hover:bg-zinc-800 disabled:opacity-50 disabled:cursor-not-allowed ${FOCUS_RING}`

// A square icon button (the length stepper). The same border and text as SECONDARY_BUTTON, so it reads
// as pressable; it only looks disabled when it is, at the ends of the range.
export const ICON_BUTTON = `h-11 w-11 shrink-0 rounded-xl border border-zinc-500 bg-zinc-800/60 flex items-center justify-center text-zinc-100 hover:bg-zinc-800 disabled:border-zinc-800 disabled:bg-zinc-900 disabled:text-zinc-600 disabled:cursor-not-allowed ${FOCUS_RING}`

// A full-width secondary button under a primary one: the same height, so the pair reads as a pair.
export const SECONDARY_BLOCK = `${SECONDARY_BUTTON.replace('min-h-11', 'min-h-12')} w-full`

export const QUIET_BUTTON = `min-h-11 rounded-xl px-3 text-sm font-semibold text-orange-300 hover:text-orange-200 hover:bg-zinc-800/60 disabled:opacity-50 disabled:cursor-not-allowed ${FOCUS_RING}`

export const FIELD = `w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-3 text-base text-white placeholder:text-zinc-400 ${FOCUS_RING}`

// Heading that takes focus when a screen opens, so a screen reader starts at the new screen. It is not
// a control, so it gets no focus ring: a ring around a title reads as a selected card.
export const SCREEN_HEADING = 'text-xl font-bold text-white focus:outline-none'
