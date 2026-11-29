// Class strings shared by the builder's screens, so the buttons look and focus the same everywhere.

export const FOCUS_RING = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-orange-400'

export const PRIMARY_BUTTON = `w-full min-h-12 rounded-xl bg-gradient-to-r from-orange-600 to-red-600 px-4 text-base font-semibold text-white hover:opacity-90 transition-opacity disabled:opacity-50 disabled:cursor-not-allowed ${FOCUS_RING}`

export const SECONDARY_BUTTON = `min-h-11 rounded-xl border border-zinc-700 bg-zinc-800/60 px-4 text-sm font-semibold text-zinc-100 hover:bg-zinc-800 disabled:opacity-50 disabled:cursor-not-allowed ${FOCUS_RING}`

export const QUIET_BUTTON = `min-h-11 rounded-xl px-3 text-sm font-semibold text-orange-300 hover:text-orange-200 hover:bg-zinc-800/60 disabled:opacity-50 disabled:cursor-not-allowed ${FOCUS_RING}`

export const FIELD = `w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-3 text-base text-white placeholder:text-zinc-500 ${FOCUS_RING}`

// Heading that takes focus when a screen opens, so a screen reader starts at the new screen.
export const SCREEN_HEADING = `text-xl font-bold text-white ${FOCUS_RING}`
