import { expect, test } from "vitest";
import { CameraSetting } from "./camera-setting.ts";

function shelf(camera?: string) {
  const kept = new Map(camera === undefined ? [] : [["camera", camera]]);
  return {
    getItem: (name: string) => kept.get(name) ?? null,
    setItem: (name: string, text: string) => void kept.set(name, text),
  };
}

test("the camera moves at its usual speed, and the edges move it, until somebody says otherwise", () => {
  expect(new CameraSetting(shelf())).toMatchObject({ speed: 100, edges: true });
});

test("both are remembered", () => {
  const kept = shelf();
  new CameraSetting(kept).change({ speed: 160 });
  new CameraSetting(kept).change({ edges: false });
  expect(new CameraSetting(kept)).toMatchObject({ speed: 160, edges: false });
});

test("the speed stays within what the slider has", () => {
  const setting = new CameraSetting(shelf());
  setting.change({ speed: 900 });
  expect(setting.speed).toBe(200);
  setting.change({ speed: 0 });
  expect(setting.speed).toBe(40);
});

test("nonsense in the memory is left out, and only that", () => {
  for (const nonsense of ["", "null", "7", "{", '{"speed":"fast"}', '{"speed":null}']) {
    expect(new CameraSetting(shelf(nonsense)), nonsense).toMatchObject({ speed: 100, edges: true });
  }
  const some = new CameraSetting(shelf('{"speed":-3,"edges":false}'));
  expect(some).toMatchObject({ speed: 40, edges: false });
});
