import assert from "node:assert/strict";
import { test } from "node:test";
import { STONES, makeStone } from "../src/stones.js";

const [W, H] = [128, 64];

test("a stone's map meets itself without a seam", () => {
  for (let i = 0; i < STONES.length; i++) {
    const map = makeStone(i, W, H);
    const step = (a, b) => {
      let sum = 0;
      for (let row = 0; row < H; row++) {
        for (let c = 0; c < 3; c++) sum += Math.abs(map[(row * W + a) * 3 + c] - map[(row * W + b) * 3 + c]);
      }
      return sum;
    };
    let usual = 0;
    for (let col = 0; col < W - 1; col++) usual = Math.max(usual, step(col, col + 1));
    assert.ok(step(W - 1, 0) <= usual * 1.2, `${STONES[i].name} has a seam`);
  }
});

test("every stone looks different, and the same each time", () => {
  const average = (map) => [0, 1, 2].map((c) => map.filter((_, i) => i % 3 === c).reduce((a, b) => a + b, 0) / (W * H));
  const tones = STONES.map((_, i) => average(makeStone(i, W, H)));
  for (let i = 0; i < tones.length; i++) {
    for (let j = 0; j < i; j++) {
      const apart = Math.hypot(...tones[i].map((v, c) => v - tones[j][c]));
      assert.ok(apart > 18, `${STONES[i].name} and ${STONES[j].name} look alike`);
    }
  }
  assert.deepEqual(makeStone(2, W, H), makeStone(2, W, H));
});
