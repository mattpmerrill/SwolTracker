import { describe, expect, it } from "vitest";
import { exerciseIdentityKey, normalizeExerciseName } from "../exercises";

describe("exerciseIdentityKey", () => {
  it("gives a blank name an empty key", () => {
    for (const blank of ["", "   ", "\n\t", "---", " _ . "]) expect(exerciseIdentityKey(blank)).toBe("");
  });

  it("lowercases, turns punctuation into spaces and collapses whitespace", () => {
    expect(exerciseIdentityKey("  Goblet   SQUAT ")).toBe("goblet squat");
    expect(exerciseIdentityKey("Close-Grip_Floor.Press")).toBe("close grip floor press");
    expect(exerciseIdentityKey("Single-Leg RDL (light)")).toBe("single leg rdl light");
  });

  it("maps an exact alias to the canonical name's key", () => {
    expect(exerciseIdentityKey("bench press")).toBe("barbell bench press");
    expect(exerciseIdentityKey("BENCH")).toBe("barbell bench press");
    expect(exerciseIdentityKey("Barbell Bench Press")).toBe("barbell bench press");
    expect(exerciseIdentityKey("OHP")).toBe(exerciseIdentityKey("Overhead Press"));
    expect(exerciseIdentityKey("rdl")).toBe(exerciseIdentityKey("Romanian Deadlift"));
    expect(exerciseIdentityKey("squat")).toBe("barbell back squat");
  });

  it("matches an alias that carries punctuation, as typed or cleaned", () => {
    expect(exerciseIdentityKey("1-arm db row")).toBe("dumbbell row");
    expect(exerciseIdentityKey("T-Bar Row")).toBe(exerciseIdentityKey("t bar row"));
  });

  it("shares a key between the singular and plural of the last word", () => {
    expect(exerciseIdentityKey("Face Pull")).toBe(exerciseIdentityKey("Face Pulls"));
    expect(exerciseIdentityKey("Pull-Up")).toBe(exerciseIdentityKey("Pull Ups"));
    expect(exerciseIdentityKey("Chin-Up")).toBe(exerciseIdentityKey("Chin-Ups"));
    // not in the alias table, so the plural rule alone has to do it
    expect(exerciseIdentityKey("Sled Drag")).toBe(exerciseIdentityKey("Sled Drags"));
  });

  it("leaves words alone that are not a plural", () => {
    expect(exerciseIdentityKey("Cable Crossover Press")).toBe("cable crossover press");
    expect(exerciseIdentityKey("Abs")).toBe("abs");
    expect(exerciseIdentityKey("Zercher Squats")).toBe("zercher squat");
  });

  it("does not match by substring or word overlap", () => {
    const names = [
      "Goblet Squat",
      "Barbell Back Squat",
      "Close-Grip Bench Press",
      "Barbell Bench Press",
      "Incline Dumbbell Curl",
      "Barbell Curl",
      "Trap Bar Deadlift",
      "Deadlift",
      "Hammer Curl",
      "Dumbbell Curl",
      "Stiff-Leg Deadlift",
      "Romanian Deadlift",
      "Seated Cable Row",
      "Cable Row",
    ];
    expect(new Set(names.map(exerciseIdentityKey)).size).toBe(names.length);
    // the fuzzy matcher the key replaces gets these wrong, which is why the key exists
    expect(normalizeExerciseName("Goblet Squat")).toBe("Barbell Back Squat");
  });

  it("keeps aliases that are a different movement apart from their canonical exercise", () => {
    expect(exerciseIdentityKey("hammer curl")).toBe("hammer curl");
    expect(exerciseIdentityKey("Hammer Curls")).toBe("hammer curl");
    expect(exerciseIdentityKey("stiff leg deadlift")).toBe("stiff leg deadlift");
    expect(exerciseIdentityKey("seated row")).toBe("seated row");
  });

  it("never returns a key with surrounding or doubled spaces", () => {
    for (const name of [" a ", "a  b", "-a-", "a - b", "Face   Pull "]) {
      const key = exerciseIdentityKey(name);
      expect(key).toBe(key.trim());
      expect(key).not.toMatch(/\s{2,}/);
    }
  });
});
