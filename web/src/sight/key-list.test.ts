import { expect, test } from "vitest";
import { WISHES, type Wish } from "../keys.ts";
import { LIST } from "./key-list.ts";

test("everything that a key does is in the list once, or it could not be changed", () => {
  const listed = LIST.flatMap(({ rows }) => rows)
    .flatMap(({ parts }) => parts)
    .flatMap((part) => ("wish" in part ? [part.wish] : []));
  expect(listed.sort()).toEqual((Object.keys(WISHES) as Wish[]).sort());
});
