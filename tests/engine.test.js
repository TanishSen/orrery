import assert from "node:assert/strict";
import { test } from "node:test";
import { STEP, TURNS, aim, carryOn, createGame, difficulty, foresee, release, shouldRelease, step, takeOver } from "../src/engine.js";

const TAU = Math.PI * 2;

function run(game, seconds, each = () => {}) {
  const events = [];
  for (let t = 0; t < seconds; t += STEP) {
    events.push(...step(game));
    if (each(game, events) === false) break;
  }
  return events;
}

const distance = (game, p) => Math.hypot(game.comet.x - p.x, game.comet.y - p.y);

test("the same seed gives the same planets", () => {
  const places = (seed) => createGame({ seed }).planets.map((p) => [p.x, p.y, p.ring]);
  assert.deepEqual(places(7), places(7));
  assert.notDeepEqual(places(7), places(8));
});

test("a waiting comet stays on its ring", () => {
  const game = createGame({ seed: 3 });
  run(game, 2, () => {
    assert.ok(Math.abs(distance(game, game.planets[0]) - game.planets[0].ring) < 1.5);
  });
  assert.equal(game.phase, "orbit");
});

test("a good release is caught by the next planet and scores", () => {
  const game = createGame({ seed: 5 });
  const events = run(game, 10, (g, seen) => {
    if (g.at === 0 && shouldRelease(g, 0)) release(g);
    return !seen.length;
  });
  assert.equal(events[0].type, "catch");
  assert.equal(game.at, 1);
  assert.equal(game.score, events[0].points);
});

test("a release away from every planet loses the comet", () => {
  const game = createGame({ seed: 5 });
  run(game, 10, (g) => !(aim(g) === Infinity && aim(g, g.planets[2]) === Infinity));
  assert.equal(release(game), true);
  const events = run(game, 3, (g) => g.phase !== "lost");
  assert.equal(events.at(-1).type, "lost");
  assert.equal(game.score, 0);
});

test("a ring wears out after its last turn", () => {
  const game = createGame({ seed: 2 });
  const events = run(game, 30, (g) => {
    if (g.at === 0 && shouldRelease(g)) release(g);
    return g.at === 0 || g.phase === "orbit";
  });
  assert.equal(events.at(-1).type, "slip");
  assert.ok(game.swept >= TURNS * TAU);
});

test("the first ring never wears out", () => {
  const game = createGame({ seed: 2 });
  run(game, 60);
  assert.equal(game.phase, "orbit");
});

test("the demo plays on forever and never gets harder", () => {
  const game = createGame({ seed: 4, demo: true });
  run(game, 300, (g) => void (shouldRelease(g) && release(g)));
  assert.ok(game.at > 50);
  assert.equal(game.planets.at(-1).ring, difficulty(0).ring);
});

test("taking over from the demo starts the score at nothing", () => {
  for (const phase of ["orbit", "flight"]) {
    const game = createGame({ seed: 4, demo: true });
    run(game, 60, (g) => {
      if (shouldRelease(g)) release(g);
      return !(g.at >= 5 && g.phase === phase);
    });
    takeOver(game);
    assert.equal(game.score, 0);
    const events = run(game, 20, (g, seen) => {
      if (shouldRelease(g)) release(g);
      return seen.filter((e) => e.type === "catch").length < 2;
    }).filter((e) => e.type === "catch");
    assert.deepEqual(events.map((e) => e.points), phase === "orbit" ? [1, 1] : [0, 1]);
  }
});

test("a comet that has just been caught cannot be let go by the same tap", () => {
  const game = createGame({ seed: 5 });
  run(game, 10, (g, seen) => {
    if (g.at === 0 && shouldRelease(g, 0)) release(g);
    return !seen.length;
  });
  assert.equal(release(game), false);
  run(game, 0.2);
  assert.equal(release(game), true);
});

test("nothing can be let go twice, or after the comet is lost", () => {
  const game = createGame({ seed: 5 });
  assert.equal(release(game), true);
  assert.equal(release(game), false);
  game.phase = "lost";
  assert.equal(release(game), false);
});

test("a catch at the edge of the ring is worth one more", () => {
  const scoreFor = (share) => {
    const game = createGame({ seed: 5 });
    const p = game.planets[1];
    // Fly past the planet, off centre by a share of its ring, from so near that its
    // pull can't change much.
    game.phase = "flight";
    Object.assign(game.comet, { x: p.x - 50, y: p.y + p.ring * share, heading: 0 });
    game.planets.splice(2, 2, ...game.planets.slice(2).map((q) => ({ ...q, x: 9999, y: 9999 })));
    return run(game, 3, (g, seen) => !seen.length)[0];
  };
  assert.deepEqual([scoreFor(0.1).graze, scoreFor(0.1).points], [false, 1]);
  assert.deepEqual([scoreFor(1.12).graze, scoreFor(1.12).points], [true, 2]);
});

test("catching a planet further on counts the ones it skipped", () => {
  const game = createGame({ seed: 5 });
  const p = game.planets[2];
  game.phase = "flight";
  Object.assign(game.comet, { x: p.x + 130, y: p.y, heading: Math.PI });
  const [event] = run(game, 2, (g, seen) => !seen.length);
  assert.equal(event.skipped, 1);
  assert.equal(event.points, 2);
});

test("a caught comet never touches the planet", () => {
  for (let seed = 1; seed <= 20; seed++) {
    const game = createGame({ seed });
    run(game, 60, (g) => {
      if (shouldRelease(g)) release(g);
      if (g.phase === "orbit") {
        const p = g.planets[g.at];
        assert.ok(distance(g, p) > p.radius + 4, `seed ${seed}, planet ${g.at}`);
      }
    });
  }
});

// One planet and a comet flying past it, `side` away from its middle at the nearest.
function flyby(side) {
  const game = createGame({ seed: 5 });
  const [first, p] = game.planets;
  game.planets = [{ ...first, x: 1e7, y: 1e7, sway: 0 }, p];
  game.phase = "flight";
  Object.assign(game.comet, { x: p.x - 400, y: p.y + side, heading: 0 });
  return { game, p };
}

test("a planet bends the path of a comet that passes close by, very slightly", () => {
  const { game, p } = flyby(125);
  run(game, 3, (g) => g.phase === "flight");
  const degrees = (-game.comet.heading * 360) / TAU;
  assert.ok(degrees > 3 && degrees < 12, `${degrees} degrees`);
  assert.equal(game.at, 0, `planet ${p.n} should not have caught it`);
});

test("gravity follows Newton's law: twice as far away, a quarter of the pull", () => {
  const pull = (side) => {
    const { game, p } = flyby(side);
    game.comet.x = p.x;
    const { speed } = game.comet;
    step(game);
    return Math.abs(Math.sin(game.comet.heading) * game.comet.speed) / speed;
  };
  assert.ok(Math.abs(pull(150) / pull(300) - 4) < 1e-6);
});

test("a comet gains speed on the way in, and has the same energy all the way", () => {
  const { game, p } = flyby(125);
  const start = game.comet.speed;
  const energy = () => game.comet.speed ** 2 / 2 - (12 * p.radius ** 3) / distance(game, p);
  const before = energy();
  let top = 0;
  run(game, 3, (g) => {
    top = Math.max(top, g.comet.speed);
    assert.ok(Math.abs(energy() / before - 1) < 0.002);
    return g.phase === "flight";
  });
  assert.ok(top > start * 1.02);
});

test("the comet's speed never jumps, not even when it is let go or caught", () => {
  for (let seed = 1; seed <= 10; seed++) {
    const game = createGame({ seed });
    let { speed } = game.comet;
    run(game, 90, (g) => {
      if (shouldRelease(g)) release(g);
      assert.ok(Math.abs(g.comet.speed - speed) < 2, `from ${speed} to ${g.comet.speed}`);
      speed = g.comet.speed;
    });
    assert.ok(game.at > 10);
  }
});

test("a comet that carries on goes at the speed of its planet again", () => {
  const game = createGame({ seed: 5 });
  release(game);
  run(game, 8, (g) => g.phase === "flight");
  assert.equal(game.phase, "lost");
  assert.notEqual(game.comet.speed, difficulty(0).speed);
  carryOn(game);
  assert.equal(game.comet.speed, difficulty(0).speed);
});

test("the dotted line shows the very path the comet takes", () => {
  let caught = 0;
  for (let seed = 1; seed <= 12; seed++) {
    for (const wait of [0.4, 1.1, 1.9, 2.6, 3.3]) {
      const game = createGame({ seed });
      run(game, wait);
      const { points, planet } = foresee(game, 3);
      release(game);
      const path = [];
      const events = run(game, 3, (g, seen) => {
        if (seen.length) return false;
        path.push([g.comet.x, g.comet.y]);
      });
      const [event] = events;
      assert.equal(event?.type === "catch" ? event.planet : null, planet);
      const n = Math.min(path.length, points.length);
      assert.deepEqual(path.slice(0, n), points.slice(0, n));
      caught += Boolean(planet);
    }
  }
  assert.ok(caught > 5);
});

test("a comet that nobody catches is lost in the end", () => {
  for (let seed = 1; seed <= 40; seed++) {
    for (const wait of [0.3, 0.9, 1.5, 2.1, 2.7]) {
      const game = createGame({ seed });
      run(game, wait);
      release(game);
      run(game, 8, (g) => g.phase === "flight");
      assert.notEqual(game.phase, "flight", `seed ${seed} after ${wait} seconds`);
    }
  }
});

test("every planet can be reached, however far you get", () => {
  for (const heading of [-Math.PI / 2, 0]) {
    for (let seed = 1; seed <= 25; seed++) {
      const game = createGame({ seed, heading });
      run(game, 600, (g) => {
        if (shouldRelease(g)) release(g);
        return g.at < 80 && g.phase !== "lost";
      });
      assert.ok(game.at >= 80, `seed ${seed} was lost at planet ${game.at}`);
    }
  }
});

test("it gets harder, but only up to a point", () => {
  assert.ok(difficulty(20).speed > difficulty(0).speed);
  assert.ok(difficulty(20).ring < difficulty(0).ring);
  const late = difficulty(1000);
  // The time you have to let go stays about a tenth of a second.
  const window = (2 * Math.asin((late.ring + 14) / late.gap)) / (late.speed / late.ring);
  assert.ok(window > 0.095, `only ${window.toFixed(3)} seconds`);
});
