// Everything that happens once the comet is lost: the replay, the figure the
// planets make, the line about the player, and the names on the board.
import assert from "node:assert/strict";
import { test } from "node:test";
import { STEP, createGame, release, shouldRelease, step, takeOver } from "../src/engine.js";
import { MOST, figure, nextFigure } from "../src/figures.js";
import { nameId, nameProblem, tidyName } from "../src/names.js";
import { reading } from "../src/reading.js";
import { headingOf, isRun, replay } from "../src/replay.js";

// Plays a game the way the page does, and writes down the run as it goes.
function fly({ seed, wide = true, start = -1, goal = 8, wait = 0.55 }) {
  const game = createGame({ seed, heading: headingOf(wide), demo: start >= 0 });
  const run = { seed, wide, start, releases: [] };
  for (let now = 0; now < 200000; now++) {
    if (now === start) takeOver(game);
    if (now < start) {
      if (shouldRelease(game)) release(game);
    } else {
      const done = game.score >= goal;
      const away = game.planets.slice(game.at + 1).every((p) => {
        const c = game.comet;
        return (p.x - c.x) * Math.cos(c.heading) + (p.y - c.y) * Math.sin(c.heading) < 0;
      });
      if ((done ? away : shouldRelease(game, wait)) && release(game)) run.releases.push(now);
    }
    for (const event of step(game, STEP)) if (event.type === "lost") return { run, game };
  }
  throw new Error("the comet was never lost");
}

test("a run flown again gives the same score", () => {
  for (let seed = 1; seed <= 30; seed++) {
    const { run, game } = fly({ seed, wide: seed % 2 === 0, start: seed % 3 ? seed * 200 : -1, goal: 4 + (seed % 20) });
    const again = replay(run);
    assert.equal(again.score, game.score);
    assert.equal(again.catches, game.catches);
    assert.equal(again.planets, Math.min(MOST, game.at - game.from + 1));
  }
});

// Browsers round sines and cosines differently in the last digit, and the server
// has to agree with all of them.
test("a run flown in another browser still scores the same", () => {
  const runs = Array.from({ length: 25 }, (_, i) => fly({ seed: 900 + i, goal: 25, start: i * 500 }));
  const real = {};
  let n = 1;
  for (const name of ["sin", "cos", "atan2", "atan", "exp", "hypot"]) {
    real[name] = Math[name];
    Math[name] = (...args) => {
      n = (n * 48271) % 2147483647;
      return real[name](...args) * (1 + ((n % 5) - 2) * Number.EPSILON);
    };
  }
  try {
    for (const { run, game } of runs) assert.equal(replay(run)?.score, game.score);
  } finally {
    Object.assign(Math, real);
  }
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

test("every number of planets has a figure with a place for each", () => {
  for (let n = 1; n <= 40; n++) {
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
        assert.ok(gap > 0.24, `${name} with ${n}: ${i} and ${j} are ${gap.toFixed(2)} apart`);
      }
    }
  }
});

test("the next figure is always further on, until the last", () => {
  assert.deepEqual(nextFigure(7), { name: "Fish", more: 1 });
  assert.deepEqual(nextFigure(13), { name: "Flower", more: 3 });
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
