import { describe, expect, it } from "vitest";
import {
  VARIETY_LOW_SHARE,
  collectProgramExercises,
  describeVariety,
  findCopiedWeeks,
  scoreProgramVariety,
} from "../program-variety";

type Ex = Record<string, unknown>;
const ex = (name: string, sets = 3, reps = "8", percentages?: number[] | null): Ex => ({
  name,
  sets,
  reps,
  ...(percentages === undefined ? {} : { percentages }),
});
/** A week with the given exercises on Monday and rest on the other days. */
const week = (...exercises: Ex[]) => ({
  Monday: { focus: "Training", exercises },
  Tuesday: { focus: "Rest Day", exercises: [] },
  Wednesday: { focus: "Rest Day", exercises: [] },
  Thursday: { focus: "Rest Day", exercises: [] },
  Friday: { focus: "Rest Day", exercises: [] },
  Saturday: { focus: "Rest Day", exercises: [] },
  Sunday: { focus: "Rest Day", exercises: [] },
});

const MAINS = ["Barbell Back Squat", "Barbell Bench Press"];

describe("collectProgramExercises", () => {
  it("returns distinct exercises in first-seen order with the first display name", () => {
    const weeks = [
      week(ex("Back Squat"), ex("  Face Pulls ")),
      { ...week(ex("Plank")), Friday: { focus: "x", exercises: [ex("squat"), ex("Face Pulls")] } },
    ];
    expect(collectProgramExercises(weeks)).toEqual([
      { key: "barbell back squat", name: "Back Squat" },
      { key: "face pulls", name: "Face Pulls" },
      { key: "plank", name: "Plank" },
    ]);
  });

  it("treats case, spacing and aliases of one movement as the same exercise", () => {
    const found = collectProgramExercises([week(ex("Barbell Bench Press"), ex("BENCH PRESS"), ex(" flat bench "), ex("bb bench"))]);
    expect(found).toHaveLength(1);
    expect(found[0]).toEqual({ key: "barbell bench press", name: "Barbell Bench Press" });
    expect(collectProgramExercises([week(ex("OHP"), ex("Overhead Press"), ex("RDL"), ex("Romanian Deadlift"))])).toHaveLength(2);
  });

  it("treats spelling variants of one exercise as the same exercise", () => {
    const same: string[][] = [
      ["Leg Raise", "  leg   RAISE "],
      ["Pull-Up", "Pull Ups", "pull up"],
      ["Chin-Up", "Chin Ups"],
      ["Face Pull", "Face Pulls"],
      ["Single-Leg Press", "single leg press", "Single_Leg Press"],
      ["Sled Drag", "Sled Drags"],
      ["Barbell Bench Press", "bench press"],
      ["Overhead Press", "ohp"],
    ];
    for (const names of same) {
      expect(collectProgramExercises([week(...names.map((n) => ex(n)))]), names.join(" / ")).toHaveLength(1);
    }
  });

  it("does not take near names for one exercise", () => {
    // normalizeExerciseName maps every left name onto the right one
    const pairs: [string, string][] = [
      ["Goblet Squat", "Barbell Back Squat"],
      ["Close-Grip Bench Press", "Barbell Bench Press"],
      ["Hammer Curl", "Dumbbell Curl"],
      ["Incline Dumbbell Curl", "Barbell Curl"],
      ["Stiff-Leg Deadlift", "Romanian Deadlift"],
      ["Trap Bar Deadlift", "Deadlift"],
      ["Seated Cable Row", "Cable Row"],
    ];
    for (const [a, b] of pairs) {
      expect(collectProgramExercises([week(ex(a), ex(b))]), `${a} / ${b}`).toHaveLength(2);
    }
  });

  it("ignores rest days and days without exercises", () => {
    expect(collectProgramExercises([week()])).toEqual([]);
    expect(collectProgramExercises([{ Monday: { focus: "Rest Day" } }])).toEqual([]);
  });

  it("skips malformed input instead of throwing", () => {
    const weeks = [
      null,
      "week",
      42,
      [],
      { Monday: null, Tuesday: "x", Wednesday: { exercises: "bench" }, Thursday: { exercises: null }, Friday: [] },
      { Monday: { exercises: [null, 7, "Squat", {}, { name: 5 }, { name: "" }, { name: "   " }, { sets: 3 }, ex("Plank")] } },
    ];
    expect(collectProgramExercises(weeks)).toEqual([{ key: "plank", name: "Plank" }]);
    for (const bad of [null, undefined, "x", 3, {}]) expect(collectProgramExercises(bad)).toEqual([]);
  });

  it("does not let a blank name match a real exercise", () => {
    expect(collectProgramExercises([week({ name: "" }, { name: "  " }, { name: "---" })])).toEqual([]);
  });
});

describe("scoreProgramVariety", () => {
  const previous = [week(ex("Barbell Back Squat"), ex("Barbell Bench Press"), ex("Leg Curl"), ex("Face Pulls"), ex("Plank"), ex("Ab Wheel"))];

  it("separates new from repeated exercises, sorted, with shares", () => {
    const next = [week(ex("Barbell Back Squat"), ex("Sled Push"), ex("Leg Curl"), ex("Arnold Press"))];
    const score = scoreProgramVariety({ previousWeeks: previous, nextWeeks: next, mainLifts: [] });
    expect(score.hasPrevious).toBe(true);
    expect(score.total).toBe(4);
    expect(score.newExercises).toEqual(["Arnold Press", "Sled Push"]);
    expect(score.repeatedExercises).toEqual(["Barbell Back Squat", "Leg Curl"]);
    expect(score.newShare).toBe(0.5);
    expect(score.accessoryTotal).toBe(4);
    expect(score.accessoryNew).toBe(2);
    expect(score.accessoryNewShare).toBe(0.5);
  });

  it("compares by normalized name, so an alias is a repeat", () => {
    const next = [week(ex("squat"), ex("bench press"), ex("Hip Thrust"))];
    const score = scoreProgramVariety({ previousWeeks: previous, nextWeeks: next, mainLifts: [] });
    expect(score.repeatedExercises).toEqual(["bench press", "squat"]);
    expect(score.newExercises).toEqual(["Hip Thrust"]);
  });

  it("scores a different exercise with a similar name as new, not as a repeat", () => {
    const pairs: [string, string][] = [
      ["Barbell Back Squat", "Goblet Squat"],
      ["Barbell Bench Press", "Close-Grip Bench Press"],
      ["Dumbbell Curl", "Hammer Curl"],
      ["Barbell Curl", "Incline Dumbbell Curl"],
      ["Romanian Deadlift", "Stiff-Leg Deadlift"],
      ["Deadlift", "Trap Bar Deadlift"],
      ["Cable Row", "Seated Cable Row"],
    ];
    for (const [was, now] of pairs) {
      const score = scoreProgramVariety({ previousWeeks: [week(ex(was))], nextWeeks: [week(ex(now))], mainLifts: [] });
      expect(score.newExercises, `${was} -> ${now}`).toEqual([now]);
      expect(score.repeatedExercises, `${was} -> ${now}`).toEqual([]);
      expect(score.newShare).toBe(1);
      // and the other way round
      const back = scoreProgramVariety({ previousWeeks: [week(ex(now))], nextWeeks: [week(ex(was))], mainLifts: [] });
      expect(back.newExercises, `${now} -> ${was}`).toEqual([was]);
    }
  });

  it("does not keep the main lift Deadlift when the program swaps in Trap Bar Deadlift", () => {
    const score = scoreProgramVariety({
      previousWeeks: [week(ex("Deadlift"), ex("Leg Curl"))],
      nextWeeks: [week(ex("Trap Bar Deadlift"), ex("Leg Curl"))],
      mainLifts: ["Deadlift"],
    });
    expect(score.keptMainLifts).toEqual([]);
    expect(score.droppedMainLifts).toEqual(["Deadlift"]);
    // the trap bar pull is an accessory here, and a new one
    expect(score.accessoryNew).toBe(1);
  });

  it("scores spelling variants of one exercise as repeated", () => {
    const score = scoreProgramVariety({
      previousWeeks: [week(ex("Face Pulls"), ex("Pull-Up"), ex("Leg Raise"))],
      nextWeeks: [week(ex("face pull"), ex("Pull Ups"), ex("LEG  RAISE"))],
      mainLifts: [],
    });
    expect(score.newExercises).toEqual([]);
    expect(score.repeatedExercises).toEqual(["face pull", "LEG  RAISE", "Pull Ups"]);
  });

  it("keeps main lifts out of the accessory share and reports kept and dropped ones", () => {
    const next = [week(ex("Back Squat"), ex("Leg Press"), ex("Hip Thrust"), ex("Leg Curl"))];
    const score = scoreProgramVariety({ previousWeeks: previous, nextWeeks: next, mainLifts: MAINS });
    // overall: 2 of 4 new; accessories: Leg Press and Hip Thrust new, Leg Curl repeated
    expect(score.newShare).toBe(0.5);
    expect(score.accessoryTotal).toBe(3);
    expect(score.accessoryNew).toBe(2);
    expect(score.accessoryNewShare).toBeCloseTo(2 / 3);
    expect(score.keptMainLifts).toEqual(["Barbell Back Squat"]);
    expect(score.droppedMainLifts).toEqual(["Barbell Bench Press"]);
  });

  it("matches main lifts through aliases and ignores blank or repeated ones", () => {
    const next = [week(ex("Barbell Back Squat"), ex("Leg Press"))];
    const score = scoreProgramVariety({ previousWeeks: previous, nextWeeks: next, mainLifts: ["squat", "Back Squat", "", 7, null] });
    expect(score.keptMainLifts).toEqual(["squat"]);
    expect(score.droppedMainLifts).toEqual([]);
    expect(score.accessoryTotal).toBe(1);
  });

  it("leaves a main lift that was in neither program out of both lists", () => {
    const score = scoreProgramVariety({ previousWeeks: previous, nextWeeks: [week(ex("Leg Press"))], mainLifts: ["Deadlift"] });
    expect(score.keptMainLifts).toEqual([]);
    expect(score.droppedMainLifts).toEqual([]);
  });

  it("gives a null accessory share when every exercise is a main lift", () => {
    const next = [week(ex("Back Squat"), ex("Bench"))];
    const score = scoreProgramVariety({ previousWeeks: previous, nextWeeks: next, mainLifts: MAINS });
    expect(score.accessoryTotal).toBe(0);
    expect(score.accessoryNew).toBe(0);
    expect(score.accessoryNewShare).toBeNull();
    expect(score.newShare).toBe(0);
  });

  it("counts an exercise once however many days and weeks it appears in", () => {
    const next = [week(ex("Plank")), week(ex("Plank")), { ...week(ex("Plank")), Friday: { exercises: [ex("plank")] } }];
    const score = scoreProgramVariety({ previousWeeks: [], nextWeeks: next, mainLifts: [] });
    expect(score.total).toBe(1);
  });

  it("has no previous program when the previous weeks hold no exercises", () => {
    for (const previousWeeks of [[], [week()], [null], undefined]) {
      const score = scoreProgramVariety({ previousWeeks, nextWeeks: [week(ex("Plank"), ex("Back Squat"))], mainLifts: ["Squat"] });
      expect(score.hasPrevious).toBe(false);
      expect(score.newShare).toBe(1);
      expect(score.keptMainLifts).toEqual([]);
      expect(score.droppedMainLifts).toEqual([]);
    }
  });

  it("handles an empty next program without dividing by zero", () => {
    const score = scoreProgramVariety({ previousWeeks: previous, nextWeeks: [week()], mainLifts: MAINS });
    expect(score.total).toBe(0);
    expect(score.newShare).toBe(0);
    expect(score.accessoryNewShare).toBeNull();
    expect(score.droppedMainLifts).toEqual(["Barbell Back Squat", "Barbell Bench Press"]);
  });

  it("never throws on malformed input", () => {
    expect(() => scoreProgramVariety({ previousWeeks: "x", nextWeeks: { a: 1 }, mainLifts: "squat" })).not.toThrow();
    expect(() => scoreProgramVariety({ previousWeeks: [{ Monday: { exercises: [{ name: null }] } }], nextWeeks: null })).not.toThrow();
  });
});

describe("describeVariety", () => {
  const prev = [week(...["Leg Curl", "Face Pulls", "Plank", "Ab Wheel", "Leg Press", "Hip Thrust", "Calf Raises", "Skull Crushers"].map((n) => ex(n)))];
  const score = (nextNames: string[], mainLifts: string[] = []) =>
    scoreProgramVariety({ previousWeeks: prev, nextWeeks: [week(...nextNames.map((n) => ex(n)))], mainLifts });

  it("says it is the first program when there is nothing to compare with, without a percentage", () => {
    const first = describeVariety(scoreProgramVariety({ previousWeeks: [], nextWeeks: prev, mainLifts: [] }));
    expect(first.level).toBe("first");
    expect(first.headline).toBe("Your first program here");
    expect(`${first.headline} ${first.detail}`).not.toMatch(/%/);
  });

  it("is 'good' with a rounded whole percent from the accessory share", () => {
    // 5 accessories, 3 new -> 60%
    const d = describeVariety(score(["Leg Curl", "Plank", "Sled Push", "Arnold Press", "Cable Crunch"]));
    expect(d.level).toBe("good");
    expect(d.headline).toBe("60% new compared with your last program");
    expect(d.detail).toBe("3 of 5 accessory exercises are new.");
  });

  it("rounds to a whole percent", () => {
    // 2 of 3 new -> 66.67 -> 67
    expect(describeVariety(score(["Leg Curl", "Arnold Press", "Cable Crunch"])).headline).toBe("67% new compared with your last program");
    // 1 of 3 new -> 33.33 -> 33
    expect(describeVariety(score(["Leg Curl", "Plank", "Cable Crunch"])).headline).toBe("33% new compared with your last program");
  });

  it("is 'low' below one third and says how many accessory exercises repeat", () => {
    // 1 of 4 new -> 25%
    const d = describeVariety(score(["Leg Curl", "Plank", "Ab Wheel", "Arnold Press"]));
    expect(d.level).toBe("low");
    expect(d.headline).toBe("25% new compared with your last program");
    expect(d.detail).toMatch(/^3 of 4 accessory exercises repeat from your last program\./);
  });

  it("is not low at exactly one third", () => {
    expect(VARIETY_LOW_SHARE).toBe(1 / 3);
    expect(describeVariety(score(["Leg Curl", "Plank", "Cable Crunch"])).level).toBe("good");
  });

  it("decides on the raw share, not the rounded percent", () => {
    // 4 of 13 new = 30.77%: shows as 31%, still below one third
    const old = Array.from({ length: 9 }, (_, i) => `Old ${i}`);
    const p = [week(...old.map((n) => ex(n)))];
    const n = [week(...old.map((n) => ex(n)), ...["New A", "New B", "New C", "New D"].map((x) => ex(x)))];
    const d = describeVariety(scoreProgramVariety({ previousWeeks: p, nextWeeks: n, mainLifts: [] }));
    expect(d.level).toBe("low");
    expect(d.headline).toBe("31% new compared with your last program");
  });

  it("excludes main lifts from the percentage", () => {
    // squat and bench repeat, but both accessories are new -> 100%, not 50%
    const d = describeVariety(
      scoreProgramVariety({
        previousWeeks: [week(ex("Back Squat"), ex("Bench Press"))],
        nextWeeks: [week(ex("Back Squat"), ex("Bench Press"), ex("Plank"), ex("Ab Wheel"))],
        mainLifts: MAINS,
      }),
    );
    expect(d.headline).toBe("100% new compared with your last program");
    expect(d.level).toBe("good");
  });

  it("falls back to all exercises when every exercise is a main lift", () => {
    const d = describeVariety(
      scoreProgramVariety({
        previousWeeks: [week(ex("Back Squat"), ex("Bench Press"))],
        nextWeeks: [week(ex("Back Squat"), ex("Bench Press"))],
        mainLifts: MAINS,
      }),
    );
    expect(d.level).toBe("low");
    expect(d.headline).toBe("0% new compared with your last program");
    expect(d.detail).toMatch(/^2 of 2 exercises repeat/);
  });

  it("uses singular words for one exercise", () => {
    const d = describeVariety(
      scoreProgramVariety({ previousWeeks: [week(ex("Plank"))], nextWeeks: [week(ex("Plank"))], mainLifts: [] }),
    );
    expect(d.detail).toMatch(/^1 of 1 accessory exercise repeats from your last program/);
  });

  it("names a main lift that is not in the new program", () => {
    const d = describeVariety(score(["Leg Curl", "Arnold Press"], ["Leg Press"]));
    expect(d.detail).toMatch(/Not in the new program: Leg Press\.$/);
  });

  it("reports an empty new program as low", () => {
    const d = describeVariety(scoreProgramVariety({ previousWeeks: prev, nextWeeks: [week()], mainLifts: [] }));
    expect(d.level).toBe("low");
    expect(d.detail).toMatch(/no exercises/);
  });
});

describe("findCopiedWeeks", () => {
  const squat = (percentages: number[] | null = [70, 75, 80]) => ex("Barbell Back Squat", 3, "5", percentages);
  const base = () => week(squat(), ex("Leg Curl", 3, "12"));

  it("never reports the first week", () => {
    expect(findCopiedWeeks([base()])).toEqual([]);
    expect(findCopiedWeeks([])).toEqual([]);
  });

  it("reports a week identical to the one before", () => {
    expect(findCopiedWeeks([base(), base()])).toEqual([1]);
  });

  it("reports every repeat in a run of identical weeks", () => {
    expect(findCopiedWeeks([base(), base(), base()])).toEqual([1, 2]);
  });

  it("compares with the direct predecessor only", () => {
    const other = week(ex("Plank"));
    expect(findCopiedWeeks([base(), other, base()])).toEqual([]);
    expect(findCopiedWeeks([base(), other, other])).toEqual([2]);
  });

  it("does not call a heavier week a copy (progression)", () => {
    expect(findCopiedWeeks([base(), week(squat([75, 80, 85]), ex("Leg Curl", 3, "12"))])).toEqual([]);
  });

  it("does not call a week with more sets or different reps a copy", () => {
    expect(findCopiedWeeks([base(), week(squat(), ex("Leg Curl", 4, "12"))])).toEqual([]);
    expect(findCopiedWeeks([base(), week(squat(), ex("Leg Curl", 3, "10"))])).toEqual([]);
  });

  it("does not call reordered exercises a copy", () => {
    expect(findCopiedWeeks([base(), week(ex("Leg Curl", 3, "12"), squat())])).toEqual([]);
  });

  it("does not call the same exercises on a different day a copy", () => {
    const moved = { ...week(), Wednesday: { focus: "Training", exercises: [squat(), ex("Leg Curl", 3, "12")] } };
    expect(findCopiedWeeks([base(), moved])).toEqual([]);
  });

  it("compares percentages by value, and null equals a missing list", () => {
    expect(findCopiedWeeks([week(squat([70, 75])), week(squat([70, 75]))])).toEqual([1]);
    expect(findCopiedWeeks([week(squat(null)), week(squat(null))])).toEqual([1]);
    expect(findCopiedWeeks([week(squat(null)), week(ex("Barbell Back Squat", 3, "5"))])).toEqual([1]);
    expect(findCopiedWeeks([week(squat(null)), week(squat([70]))])).toEqual([]);
    expect(findCopiedWeeks([week(squat([70, 75])), week(squat([75, 70]))])).toEqual([]);
  });

  it("matches exercises by normalized name", () => {
    expect(findCopiedWeeks([week(ex("Back Squat", 3, "5")), week(ex("barbell back squat", 3, "5"))])).toEqual([1]);
  });

  it("ignores notes, focus, muscle groups and coach notes", () => {
    const decorated = {
      ...week({ ...squat(), note: "tempo 3-1-1", muscleGroups: "quads" }, ex("Leg Curl", 3, "12")),
    };
    decorated.Monday = { ...decorated.Monday, focus: "Legs, new wording", coach_notes: "different" } as typeof decorated.Monday;
    expect(findCopiedWeeks([base(), decorated])).toEqual([1]);
  });

  it("never reports a week without exercises", () => {
    expect(findCopiedWeeks([week(), week(), week()])).toEqual([]);
    expect(findCopiedWeeks([null, null, {}, {}])).toEqual([]);
    expect(findCopiedWeeks([base(), week(), base()])).toEqual([]);
  });

  it("tolerates malformed input", () => {
    expect(findCopiedWeeks("weeks")).toEqual([]);
    expect(findCopiedWeeks(undefined)).toEqual([]);
    expect(findCopiedWeeks([base(), "x", base(), { Monday: { exercises: "bench" } }])).toEqual([]);
  });
});
