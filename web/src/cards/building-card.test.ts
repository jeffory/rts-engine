import { expect, test } from "vitest";
import { timeFor } from "./building-card.ts";

test("a squad builds faster than one person", () => {
  const rifles = { can_build: false, members: 8 };
  const engineers = { can_build: true, members: 4 };
  expect(timeFor({ build_s: 100 }, [rifles, engineers])).toBe("25 s for a squad of engineers");
  expect(timeFor({ build_s: 30 }, [engineers])).toBe("8 s for a squad of engineers");
});
