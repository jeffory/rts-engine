import { beforeEach, describe, expect, test } from "vitest";
import { Outlook, type Prospect } from "./outlook.ts";
import type { Query } from "./sim/module.ts";

const NO = 0;
const LITTLE = 1;
const WELL = 2;

/** A simulation that answers when it is told to. */
class Oracle {
  readonly asked: { query: Query; answer: (words: number[]) => Promise<void> }[] = [];
  readonly outlook = new Outlook((query) => {
    let resolve = (_: ArrayBuffer) => {};
    const promise = new Promise<ArrayBuffer>((done) => {
      resolve = done;
    });
    const answer = async (words: number[]) => {
      resolve(new Int32Array(words).buffer);
      // Once for the answer, and once for whoever waits for it.
      for (let i = 0; i < 4; i++) await Promise.resolve();
    };
    this.asked.push({ query, answer });
    return promise;
  });

  /** Questions of one sort that nobody has answered yet. */
  next(what: "harm" | "open_to") {
    const i = this.asked.findIndex(({ query }) => typeof query === "object" && what in query);
    return i < 0 ? undefined : this.asked.splice(i, 1)[0];
  }
}

let oracle: Oracle;
let outlook: Outlook;
const look = (tick: number, more: Partial<Prospect> = {}) =>
  outlook.frame({ units: [1, 2], version: 1, tick, enemy: 9, ...more });
beforeEach(() => {
  oracle = new Oracle();
  outlook = oracle.outlook;
});

describe("how well they can hurt somebody", () => {
  test("is asked once and known as soon as there is an answer", async () => {
    look(100);
    look(101);
    const question = oracle.next("harm");
    expect(question?.query).toEqual({ harm: { units: [1, 2], target: 9 } });
    expect(oracle.next("harm")).toBeUndefined();
    expect(outlook.against(9)).toBeUndefined();
    await question?.answer([LITTLE, 1]);
    expect(outlook.against(9)).toEqual({ harm: "little", catch: "walls" });
  });

  test("comes with whether they would charge into a trench", async () => {
    for (const [tick, word, charge] of [
      [100, 1, "weak"],
      [200, 2, "now"],
      [300, 0, undefined],
    ] as const) {
      look(tick);
      await oracle.next("harm")?.answer([WELL, 0, word]);
      expect(outlook.against(9)?.charge).toBe(charge);
    }
  });

  test("is never said about anybody else", async () => {
    look(100);
    const about9 = oracle.next("harm");
    look(101, { enemy: 8 });
    await about9?.answer([WELL, 0]);
    expect(outlook.against(8)).toBeUndefined();
    look(102, { enemy: 8 });
    const about8 = oracle.next("harm");
    expect(about8?.query).toEqual({ harm: { units: [1, 2], target: 8 } });
    await about8?.answer([NO, 0]);
    expect(outlook.against(8)).toEqual({ harm: "nothing", catch: undefined });
    expect(outlook.against(9)).toBeUndefined();
  });

  test("is asked again as the battle goes on, and not in every frame", async () => {
    look(100);
    await oracle.next("harm")?.answer([WELL, 0]);
    for (let tick = 100; tick < 105; tick++) look(tick);
    expect(oracle.next("harm")).toBeUndefined();
    look(105);
    expect(oracle.next("harm")).toBeDefined();
  });

  test("does not flicker while a tank turns to and fro", async () => {
    let tick = 100;
    const say = async (harm: number) => {
      look(tick);
      tick += 5;
      await oracle.next("harm")?.answer([harm, 0]);
      return outlook.against(9)?.harm;
    };
    expect(await say(WELL)).toBe("well");
    expect(await say(LITTLE)).toBe("well");
    expect(await say(WELL)).toBe("well");
    expect(await say(LITTLE)).toBe("well");
    expect(await say(LITTLE), "it stays like that").toBe("little");
  });

  test("is asked at once for another selection, and the old answer stays until then", async () => {
    look(100);
    await oracle.next("harm")?.answer([WELL, 0]);
    look(100, { units: [2], version: 2 });
    expect(outlook.against(9)?.harm).toBe("well");
    await oracle.next("harm")?.answer([NO, 0]);
    expect(outlook.against(9)?.harm).toBe("nothing");
  });

  test("is not kept from the last time that the mouse was there", async () => {
    look(100);
    await oracle.next("harm")?.answer([WELL, 0]);
    look(200);
    await oracle.next("harm")?.answer([LITTLE, 0]);
    expect(outlook.against(9)?.harm).toBe("little");
  });

  test("is not known of somebody who is gone", async () => {
    look(100);
    await oracle.next("harm")?.answer([]);
    expect(outlook.against(9)).toBeUndefined();
  });
});

describe("where they can get to", () => {
  /** A map of 64 metres on which only the westernmost ten are open. */
  const west = () => {
    const words = new Array<number>(128).fill(0);
    for (let z = 0; z < 64; z++) words[2 * z] = (1 << 10) - 1;
    return words;
  };

  test("is unknown at first, and then known everywhere at once", async () => {
    look(100, { enemy: undefined });
    expect(oracle.next("harm")).toBeUndefined();
    expect(outlook.leadsTo({ x: 40, z: 40 }, 3)).toBe(true);
    const question = oracle.next("open_to");
    expect(question?.query).toEqual({ open_to: { units: [1, 2] } });
    await question?.answer(west());
    expect(outlook.leadsTo({ x: 5, z: 40 }, 3)).toBe(true);
    expect(outlook.leadsTo({ x: 40, z: 40 }, 3)).toBe(false);
  });

  test("does not mind a wall or a ditch that is only a step wide", async () => {
    look(100);
    await oracle.next("open_to")?.answer(west());
    // The middle of the last open cell is at 9.5.
    expect(outlook.leadsTo({ x: 12.4, z: 40.5 }, 3)).toBe(true);
    expect(outlook.leadsTo({ x: 12.6, z: 40.5 }, 3)).toBe(false);
    expect(outlook.leadsTo({ x: 15, z: 40.5 }, 6)).toBe(true);
  });

  test("is asked again now and then, and at once for others", async () => {
    look(100);
    await oracle.next("open_to")?.answer(west());
    look(119);
    expect(oracle.next("open_to")).toBeUndefined();
    look(120);
    await oracle.next("open_to")?.answer(west());
    look(121, { version: 2 });
    expect(oracle.next("open_to")).toBeDefined();
  });

  test("is forgotten once nobody is selected", async () => {
    look(100);
    await oracle.next("open_to")?.answer(west());
    look(101, { units: [], version: 2 });
    expect(oracle.next("open_to")).toBeUndefined();
    look(102, { version: 3 });
    expect(outlook.leadsTo({ x: 40, z: 40 }, 3)).toBe(true);
  });
});
