import { expect, test } from "vitest";
import { describePost } from "./post.ts";

test("the post says whose it is, and how long it can still be taken back", () => {
  const post = (post: "ours" | "contested" | "taken", overrun: number) =>
    describePost({ post, overrun }, 20);
  expect(post("ours", 0)).toEqual({ words: "The post is ours", tone: "calm" });
  expect(post("ours", 40)).toEqual({ words: "The post is ours again", tone: "calm" });
  expect(post("contested", 0)).toEqual({ words: "The enemy is at the post", tone: "worry" });
  expect(post("taken", 0)).toEqual({ words: "Enemy on the post, lost in 20 s", tone: "alarm" });
  expect(post("taken", 42)).toEqual({ words: "Enemy on the post, lost in 12 s", tone: "alarm" });
});

test("one that the enemy holds is something to take", () => {
  const post = (post: "ours" | "contested" | "taken", overrun: number) =>
    describePost({ post, overrun }, 20, false);
  expect(post("ours", 0)).toEqual({ words: "The enemy holds the post", tone: "calm" });
  expect(post("contested", 0)).toEqual({ words: "We fight for the post", tone: "calm" });
  expect(post("taken", 42)).toEqual({ words: "We are on the post, won in 12 s", tone: "calm" });
});
