import { z } from 'zod'
import { aiNotesSchema, weekCountSchema } from './validation'

// What the lifter asks for when a program ends (the "next program" generator). One validated object
// is what the prompts and the save read, so a bad value stops at the form and not in a model reply.
//
// Kept out of validation.js on purpose: that file is in the entry chunk, and a zod schema is not
// tree-shaken, so a schema added there would ship to every visitor before any screen uses it.

export const PROGRAM_DIRECTIONS = ['build_on', 'change_focus', 'deload_first']
// The cycle's goal column takes at most 200 characters (migration 045).
export const PROGRAM_GOAL_MAX = 200
// A one- or two-week request is for someone who is on no program ("just plan my next week"); a real
// program is 3 or more weeks. Both are valid; programGeneration.js plans the short ones without an outline request.
export const SHORT_PROGRAM_MAX_WEEKS = 2

export const programBriefSchema = z
  .object({
    direction: z.enum(PROGRAM_DIRECTIONS).default('build_on'),
    // Blank counts as "not given": change_focus needs one, the other directions fall back to the last program's goal.
    goal: z.string().trim().max(PROGRAM_GOAL_MAX).optional().transform((goal) => goal || undefined),
    weekCount: weekCountSchema,
    // A program week number, counted from the program start date; the database accepts up to 10000.
    startWeek: z.number().int().min(1).max(10000).default(1),
    notes: aiNotesSchema.transform((notes) => (notes ?? '').trim()),
    // Set by the "more variety" button: the outline must then bring in mostly new accessory work.
    forceVariety: z.boolean().default(false),
  })
  .superRefine((brief, ctx) => {
    if (brief.direction === 'change_focus' && !brief.goal) {
      ctx.addIssue({ code: 'custom', path: ['goal'], message: 'Say what the new program is for' })
    }
  })
