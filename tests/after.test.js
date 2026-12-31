// Everything that happens once the comet is lost: the replay, the figure the
// planets make, the line about the player, and the names on the board.
import assert from "node:assert/strict";
import { test } from "node:test";
import * as maths from "../src/maths.js";
import { MOST, figure, nextFigure } from "../src/figures.js";
import { nameId, nameProblem, tidyName } from "../src/names.js";
import { reading } from "../src/reading.js";
import { Trip, isRun, replay } from "../src/replay.js";
import { fly } from "./fly.js";

test("a run flown again gives the same score", () => {
  for (let seed = 1; seed <= 30; seed++) {
    const { run, game } = fly({ seed, wide: seed % 2 === 0, start: seed % 3 ? seed * 200 : -1, goal: 4 + (seed % 20) });
    const again = replay(run);
    assert.equal(again.score, game.score);
    assert.equal(again.catches, game.catches);
    assert.equal(again.planets, Math.min(MOST, game.at - game.from + 1));
  }
});

test("a run followed as it happens scores the same at every point", () => {
  for (let seed = 1; seed <= 20; seed++) {
    const { run, news, game } = fly({ seed, wide: seed % 2 === 0, start: seed % 3 ? seed * 200 : -1, goal: 4 + (seed % 20) });
    const trip = new Trip(run);
    for (const { releases, step, score } of news) {
      trip.releases = run.releases.slice(0, releases);
      assert.equal(trip.fly(step), true);
      assert.equal(trip.game.score, score);
    }
    assert.deepEqual(trip.result, replay(run));
    assert.equal(trip.result.score, game.score);
  }
});

// Browsers round sines and cosines differently in the last digit, and a few planets
// later that is the difference between a catch and a miss. So the game has its own.
test("a run doesn't depend on how a browser rounds its sines", () => {
  const runs = Array.from({ length: 25 }, (_, i) => fly({ seed: 900 + i, goal: 40, start: i * 500 }));
  const exact = ["abs", "ceil", "floor", "imul", "max", "min", "round", "sqrt"];
  const real = {};
  for (const name of Object.getOwnPropertyNames(Math)) {
    if (typeof Math[name] !== "function" || exact.includes(name)) continue;
    real[name] = Math[name];
    Math[name] = () => assert.fail(`the game asked for Math.${name}`);
  }
  try {
    for (const { run, game } of runs) assert.equal(replay(run)?.score, game.score);
  } finally {
    Object.assign(Math, real);
  }
});

test("its own sines are as good as the browser's", () => {
  const near = (mine, theirs, what) => assert.ok(Math.abs(mine - theirs) <= 4e-16 * Math.max(1, Math.abs(theirs)), `${what}: ${mine} and ${theirs}`);
  for (let i = -4000; i <= 4000; i++) {
    const x = i * 0.0371 + (i % 7) * 1e-5;
    near(maths.sin(x), Math.sin(x), `sin ${x}`);
    near(maths.cos(x), Math.cos(x), `cos ${x}`);
    near(maths.atan(x), Math.atan(x), `atan ${x}`);
    const y = ((i * 7919) % 4001) * 0.11 - 200;
    assert.ok(Math.abs(maths.atan2(y, x) - Math.atan2(y, x)) < 2e-15, `atan2 ${y} ${x}`);
    near(maths.exp(-Math.abs(x) / 9), Math.exp(-Math.abs(x) / 9), `exp ${x}`);
    assert.ok(Math.abs(maths.hypot(x, y) / Math.hypot(x, y) - 1) < 5e-16, `hypot ${x} ${y}`);
  }
  assert.deepEqual([maths.atan2(0, 0), maths.atan2(1, 0), maths.atan2(-1, 0), maths.sin(0), maths.exp(0)], [0, Math.PI / 2, -Math.PI / 2, 0, 1]);
});

test("a made-up run is turned away", () => {
  const { run } = fly({ seed: 5 });
  assert.ok(isRun(run));
  for (const change of [
    { seed: -1 },
    { seed: 1.5 },
    { wide: "yes" },
    { start: 1e9 },
    { releases: "all" },
    { releases: [5, 5] },
    { releases: [9, 3] },
    { releases: Array.from({ length: 4000 }, (_, i) => i) },
    { releases: [...run.releases, run.releases.at(-1) + 1] }, // letting go in mid-flight
    { releases: [...run.releases, 400000] }, // letting go after the end
    { releases: [] }, // never letting go
  ]) {
    assert.equal(replay({ ...run, ...change }), null, JSON.stringify(change).slice(0, 60));
  }
  assert.equal(replay(null), null);
});

// Room enough that no two planets touch, in figures of any size.
const least = (n) => (n > 34 ? 0.165 : 0.21);

test("every number of planets has a figure with a place for each", () => {
  for (let n = 1; n <= MOST + 5; n++) {
    const { name, points, strokes, trace, orbits } = figure(n);
    assert.ok(name);
    assert.equal(points.length, Math.min(n, MOST), name);
    if (orbits) assert.equal(orbits.length, points.length);
    for (const [x, y] of [...points, ...strokes.flat(), ...trace]) {
      assert.ok(Math.abs(x) <= 1.001 && Math.abs(y) <= 1.001, `${name} stays in its box`);
    }
    for (let i = 0; i < points.length; i++) {
      for (let j = 0; j < i; j++) {
        const gap = Math.hypot(points[i][0] - points[j][0], points[i][1] - points[j][1]);
        assert.ok(gap > least(n), `${name} with ${n}: ${i} and ${j} are ${gap.toFixed(2)} apart`);
      }
    }
  }
});

test("the next figure is always further on, until the last", () => {
  assert.deepEqual(nextFigure(7), { name: "Fish", more: 1 });
  assert.deepEqual(nextFigure(13), { name: "Key", more: 1 });
  assert.deepEqual(nextFigure(25), { name: "Rocket", more: 2 });
  const names = new Set(Array.from({ length: MOST }, (_, i) => figure(i + 1).name));
  assert.equal(names.size, 36);
  assert.equal(nextFigure(MOST), null);
});

test("the line about the player comes from how they flew", () => {
  const flight = { catches: 10, grazes: 0, leaps: 0, slipped: false, wait: 0.9 };
  const fact = (change) => reading({ ...flight, ...change }).fact;
  assert.match(fact({ catches: 0 }), /dotted line/);
  assert.match(fact({ leaps: 2 }), /leapt past a planet twice/);
  assert.match(fact({ grazes: 4 }), /4 of your 10 catches/);
  assert.match(fact({ slipped: true }), /wore out/);
  assert.match(fact({ wait: 1.64 }), /1\.6 turns/);
  assert.match(fact({ catches: 1, wait: 0 }), /one planet/);
  assert.notEqual(reading(flight, 0).line, reading(flight, 0.99).line);
  assert.ok(reading(flight, 1).line);
});

test("names are tidied, checked and matched whatever their capitals", () => {
  assert.equal(tidyName("  Asha   Rao "), "Asha Rao");
  assert.equal(nameId("ASHA rao"), nameId(" Asha Rao"));
  for (const good of ["Asha", "Al", "তনিশ", "José", "O'Neil", "player_1"]) assert.equal(nameProblem(good), "");
  for (const bad of ["", " a ", "x".repeat(17), "<b>hi</b>", "🙂🙂", "..", null]) assert.notEqual(nameProblem(bad), "");
});

test("a run that never lets go is refused at once", () => {
  const began = performance.now();
  for (let seed = 0; seed < 200; seed++) {
    assert.equal(replay({ seed, wide: true, start: -1, releases: [] }), null);
    assert.equal(replay({ seed, wide: true, start: 40, releases: [] }), null);
  }
  assert.ok(performance.now() - began < 1000);
});
