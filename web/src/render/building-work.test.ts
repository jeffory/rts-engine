import { expect, test } from "vitest";
import { IDLE, type Task, Work } from "./building-work.ts";

const pass = (work: Work, task: Task, seconds: number) => {
  for (let i = 0; i < seconds * 20; i++) work.advance(task, 0.05);
};
const training = (left: number): Task => ({ busy: true, left, broken: false });

test("the cage is up when nothing is going on, and nothing runs", () => {
  const work = new Work();
  pass(work, IDLE, 20);
  expect(work.lift).toBe(1);
  expect(work.worked).toBe(0);
});

test("the cage goes down for whoever is trained, and is up again in time", () => {
  const work = new Work();
  pass(work, training(15), 3);
  expect(work.lift).toBe(0);
  for (let left = 12; left > 0; left -= 0.05) work.advance(training(left), 0.05);
  expect(work.lift).toBe(1);
  work.arrived();
  // They have to get out before it goes down for the next one.
  pass(work, training(15), 1.5);
  expect(work.lift).toBe(1);
  pass(work, training(13), 3);
  expect(work.lift).toBe(0);
});

test("the machines get going and come to a stop bit by bit", () => {
  const work = new Work();
  pass(work, training(9), 0.5);
  expect(work.pace).toBeCloseTo(0.35);
  pass(work, training(9), 3);
  expect(work.pace).toBe(1);
  pass(work, IDLE, 0.5);
  expect(work.pace).toBeCloseTo(0.65);
  pass(work, IDLE, 3);
  expect(work.pace).toBe(0);
});

test("some things always turn, until it is badly damaged", () => {
  const work = new Work();
  pass(work, IDLE, 5);
  expect(work.turned).toBeCloseTo(5);
  pass(work, { ...IDLE, broken: true }, 8);
  expect(work.turned).toBeGreaterThan(5.4);
  expect(work.turned).toBeLessThan(6);
});

test("nothing runs in one that is badly damaged, and nothing jumps when it stops", () => {
  const work = new Work();
  pass(work, training(9), 0.8);
  const [lift, worked] = [work.lift, work.worked];
  work.advance({ ...training(8), broken: true }, 0.05);
  expect(work.lift).toBe(lift);
  expect(work.worked - worked).toBeLessThan(0.05);
  pass(work, { ...training(8), broken: true }, 5);
  expect([work.lift, work.pace]).toEqual([lift, 0]);
});

test("a gun turns the short way to what it shoots at, and stays there", () => {
  const work = new Work();
  work.aim(3);
  pass(work, IDLE, 0.2);
  expect(work.facing).toBeCloseTo(1);
  pass(work, IDLE, 1);
  expect(work.facing).toBeCloseTo(3);
  // Across its back, and not once around its front.
  work.aim(-3);
  pass(work, IDLE, 0.1);
  expect(work.facing).toBeCloseTo(2 * Math.PI - 3);
  pass(work, IDLE, 5);
  expect(work.facing).toBeCloseTo(2 * Math.PI - 3);
});

test("a gun that is broken turns no more", () => {
  const work = new Work();
  work.aim(1);
  pass(work, { ...IDLE, broken: true }, 2);
  expect(work.facing).toBe(0);
});
