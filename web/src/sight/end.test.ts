import { expect, test } from "vitest";
import { describeEnd } from "./end.ts";

test("the end of a battle says what was held or taken, and why", () => {
  const says = (outcome: "won" | "lost", overrun: boolean, held: boolean) =>
    describeEnd(outcome, overrun, held).join(": ");
  expect(says("won", false, true)).toBe("You held the post: The last wave is beaten.");
  expect(says("lost", true, true)).toBe("You lost the post: The enemy took it.");
  expect(says("lost", false, true)).toBe("You lost the post: None of your soldiers are left.");
  expect(says("won", true, false)).toBe("You took the post: The enemy is driven off it.");
  expect(says("won", false, false)).toBe("You took the post: The enemy is beaten.");
  expect(says("lost", false, false)).toBe(
    "The enemy kept the post: None of your soldiers are left.",
  );
});
