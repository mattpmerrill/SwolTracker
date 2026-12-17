/** The seven day names of a program week, Monday first. Owned here so the program builder does not depend on the check-in contract. */
export const PROGRAM_DAYS = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
] as const;
export type DayName = (typeof PROGRAM_DAYS)[number];
