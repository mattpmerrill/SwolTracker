// The builder's names for the app's shared controls (ui/styles.js), so there is one button and one
// field style. Only the widths and the screen heading are the builder's own.
import { BUTTON, FIELD as UI_FIELD, FOCUS_RING } from '../../ui/styles'

export { FOCUS_RING }

export const PRIMARY_BUTTON = `${BUTTON.primary} w-full`

export const SECONDARY_BUTTON = BUTTON.secondary

// A square icon button (the length stepper).
export const ICON_BUTTON = `h-12 w-12 shrink-0 rounded-control border border-edge flex items-center justify-center text-chalk hover:bg-raise-2 disabled:opacity-40 disabled:cursor-not-allowed ${FOCUS_RING}`

// A full-width secondary button under a primary one: the same height, so the pair reads as a pair.
export const SECONDARY_BLOCK = `${BUTTON.secondary} w-full`

export const QUIET_BUTTON = BUTTON.quiet

export const FIELD = `${UI_FIELD} py-3`

// Heading that takes focus when a screen opens, so a screen reader starts at the new screen. It is not
// a control, so it gets no focus ring: a ring around a title reads as a selected card.
export const SCREEN_HEADING = 'type-title text-2xl text-chalk focus:outline-none'
