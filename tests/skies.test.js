import assert from "node:assert/strict";
import { test } from "node:test";
import { SKIES, skyAt } from "../src/skies.js";
import { STONES, makeStone } from "../src/stones.js";

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const bright = (color) => {
  const [r, g, b] = color.map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
  const [low, high] = [bright(a), bright(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
};

test("a sky begins at its score and lasts until the next", () => {
  const at = [0, 9, 10, 14, 15, 19, 20, 24, 25, 39, 40, 500].map(skyAt);
  assert.deepEqual(at, [0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5]);
});

test("every sky has stones to choose from, and brings new ones", () => {
  const known = new Set(SKIES[0].stones);
  for (const { from, fresh, stones } of SKIES) {
    const all = [...fresh, ...stones];
    assert.ok(all.every((i) => STONES[i]), `the sky at ${from} names a stone that isn't there`);
    assert.equal(new Set(all).size, all.length, `the sky at ${from} has a stone twice`);
    assert.ok(all.length >= 6, `the sky at ${from} would repeat itself`);
    if (!from) continue;
    assert.equal(fresh.length, 2);
    for (const i of fresh) assert.ok(!known.has(i), `${STONES[i].name} isn't new at ${from}`);
    for (const i of stones) assert.ok(known.has(i), `${STONES[i].name} comes before its own sky`);
    for (const i of fresh) known.add(i);
  }
  assert.equal(known.size, STONES.length, "a stone is never used");
});

test("the words, the rings and the planets can be seen on every sky", () => {
  const [W, H] = [64, 32];
  for (const { from, light, line, fresh, stones } of SKIES) {
    const top = rgb(light[0]);
    assert.ok(contrast(line, top) > 5, `the ink is hard to read at ${from}`);
    assert.ok(contrast(rgb("#e9bc68"), top) > 4.5, `brass is hard to see at ${from}`);
    for (const i of [...fresh, ...stones]) {
      const map = makeStone(i, W, H);
      const tone = [0, 1, 2].map((c) => map.filter((_, k) => k % 3 === c).reduce((a, b) => a + b, 0) / (W * H));
      const apart = Math.hypot(...tone.map((v, c) => v - rgb(light[1])[c]));
      assert.ok(apart > 60, `${STONES[i].name} is lost in the sky at ${from}`);
    }
  }
});
