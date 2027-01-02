// The rules of the game. Nothing in here draws, plays sound or reads the page,
// so every rule can be tested on its own.

import { atan, atan2, cos, exp, hypot, sin } from "./maths.js";

export const STEP = 1 / 120;
export const TURNS = 3;

const TAU = Math.PI * 2;
const CATCH_MARGIN = 14; // a planet catches a little outside its ring
const NEAR = 1.9; // a comet within this many ring radii of a planet isn't lost yet
const G = 12; // how strong gravity is. The comet is light, so it is all that has to be known
const STEER = 9; // how eagerly a caught comet settles on its ring
const SETTLE = 4; // how eagerly its speed becomes that of the ring
const GRAZE = 0.76; // how close to the edge a catch has to be to earn a bonus
const LOCK = 0.12; // seconds after a catch before the comet can go again

export function random(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const wrap = (a) => a - TAU * Math.round(a / TAU);

// How hard planet number `n` is. It eases off, so late planets stay catchable.
export function difficulty(n) {
  const k = 1 - exp(-n / 14);
  return {
    ring: 100 - 28 * k,
    speed: 254 + 157 * k,
    gap: 270 + 40 * k,
    sway: n < 8 ? 0 : 44 * (1 - exp(-(n - 7) / 12)),
  };
}

// The demo behind the title stays easy. A real game gets harder from the planet
// it started at.
const level = (game, n) => (game.demo ? 0 : Math.max(0, n - game.from));

function addPlanet(game) {
  const n = game.planets.length;
  const { ring, gap, sway } = difficulty(level(game, n));
  const last = game.planets[n - 1];
  const rand = game.rand;
  let x = 0;
  let y = 0;
  if (last) {
    // Lean left and right in turn, so the route wanders without folding back.
    const lean = (0.18 + rand() * 0.62) * (n % 2 ? 1 : -1) * game.side;
    const a = game.heading + lean;
    x = last.homeX + cos(a) * gap;
    y = last.homeY + sin(a) * gap;
  }
  const swayAngle = game.heading + Math.PI / 2;
  game.planets.push({
    n,
    homeX: x,
    homeY: y,
    x,
    y,
    ring,
    radius: ring * (0.36 + rand() * 0.08),
    sway: rand() < 0.5 ? sway : 0,
    swayX: cos(swayAngle),
    swayY: sin(swayAngle),
    phase: rand() * TAU,
    look: rand(),
  });
}

export function createGame({ seed = 1, heading = -Math.PI / 2, demo = false } = {}) {
  const rand = random(seed);
  const game = {
    seed,
    rand,
    heading,
    side: rand() < 0.5 ? 1 : -1,
    time: 0,
    phase: "orbit", // "orbit", "flight" or "lost"
    planets: [],
    at: 0,
    demo,
    from: 0, // the planet this game started at, whose ring never wears out
    score: 0,
    catches: 0,
    grazes: 0,
    swept: 0, // how far round the ring the comet has gone since the catch
    sweptFrom: 0, // the angle at which it was caught
    sinceCatch: 1,
    turn: 1, // 1 is clockwise on screen, -1 is the other way
    comet: { x: 0, y: 0, heading: 0, speed: difficulty(0).speed },
  };
  for (let i = 0; i < 4; i++) addPlanet(game);
  const start = heading + Math.PI * 0.75;
  const p = game.planets[0];
  game.sweptFrom = start;
  game.comet.x = p.x + cos(start) * p.ring;
  game.comet.y = p.y + sin(start) * p.ring;
  game.comet.heading = start + Math.PI / 2;
  return game;
}

// Hands the demo's comet to the player, wherever it is. If it is between
// planets, the catch the demo lined up is free but scores nothing.
export function takeOver(game) {
  game.demo = false;
  game.from = game.phase === "flight" ? game.at + 1 : game.at;
  game.score = game.catches = game.grazes = game.swept = 0;
  game.sweptFrom = angleFrom(game.planets[game.at], game.comet);
}

const angleFrom = (p, c) => atan2(c.y - p.y, c.x - p.x);

function movePlanets(game) {
  for (let i = Math.max(0, game.at - 1); i < game.planets.length; i++) {
    const p = game.planets[i];
    if (!p.sway) continue;
    const s = sin(game.time * 0.9 + p.phase) * p.sway;
    p.x = p.homeX + p.swayX * s;
    p.y = p.homeY + p.swayY * s;
  }
}

// Lets the comet go. Returns false if there is nothing to let go of.
export function release(game) {
  if (game.phase !== "orbit" || game.sinceCatch < LOCK) return false;
  game.phase = "flight";
  return true;
}

// Puts a lost comet back on the ring of the last planet that caught it, as if no time
// had gone by since. The score stays. Returns false if the comet isn't lost.
export function carryOn(game) {
  if (game.phase !== "lost") return false;
  const c = game.comet;
  const p = game.planets[game.at];
  const start = game.heading + Math.PI * 0.75;
  game.time = game.lostAt;
  movePlanets(game);
  Object.assign(game, { phase: "orbit", turn: 1, swept: 0, sweptFrom: start, sinceCatch: 0 });
  c.x = p.x + cos(start) * p.ring;
  c.y = p.y + sin(start) * p.ring;
  c.heading = start + Math.PI / 2;
  c.speed = difficulty(level(game, game.at)).speed; // gravity has changed it since
  return true;
}

// How far the comet would pass from planet `p` if nothing pulled at it, as a share
// of its ring. Infinity when the planet is behind the comet.
export function aim(game, p = game.planets[game.at + 1]) {
  const { x, y, heading } = game.comet;
  const dx = p.x - x;
  const dy = p.y - y;
  const ahead = cos(heading);
  const across = sin(heading);
  if (dx * ahead + dy * across <= 0) return Infinity;
  return Math.abs(dx * across - dy * ahead) / p.ring;
}

function orbit(game, dt, events) {
  const c = game.comet;
  const p = game.planets[game.at];
  const dx = c.x - p.x;
  const dy = c.y - p.y;
  const dist = hypot(dx, dy) || 1;
  const angle = atan2(dy, dx);

  // Aim along the ring, leaning in or out by however far off the ring it is.
  const lean = atan((3 * (dist - p.ring)) / p.ring);
  const want = angle + game.turn * (Math.PI / 2 + lean);
  // It keeps its momentum when it is caught, and only then takes on the ring's speed.
  c.speed += (difficulty(level(game, game.at)).speed - c.speed) * (1 - exp(-SETTLE * dt));
  c.heading += (game.turn * c.speed * dt) / dist;
  c.heading += wrap(want - c.heading) * (1 - exp(-STEER * dt));
  c.x += cos(c.heading) * c.speed * dt;
  c.y += sin(c.heading) * c.speed * dt;

  const moved = wrap(atan2(c.y - p.y, c.x - p.x) - angle) * game.turn;
  game.swept += Math.max(0, moved);
  game.sinceCatch += dt;
  if (game.at > game.from && game.swept >= TURNS * TAU) {
    game.phase = "flight";
    events.push({ type: "slip" });
  }
}

// Moves a free comet on by `dt`. Every planet around it pulls at it by Newton's law:
// in proportion to its mass, and to one over the square of how far away it is. So the
// comet falls towards a planet, gains speed on the way in and loses it on the way out.
function fall(game, c, dt) {
  let vx = cos(c.heading) * c.speed;
  let vy = sin(c.heading) * c.speed;
  for (let i = game.at; i < game.planets.length; i++) {
    const p = game.planets[i];
    const dx = p.x - c.x;
    const dy = p.y - c.y;
    const dist = hypot(dx, dy);
    // They are all of the same stone, so the mass goes with the cube of the radius.
    const pull = (G * p.radius * p.radius * p.radius * dt) / (dist * dist * dist);
    vx += dx * pull;
    vy += dy * pull;
  }
  c.speed = hypot(vx, vy);
  c.heading = atan2(vy, vx);
  c.x += vx * dt;
  c.y += vy * dt;
}

// Where the comet would go if it were let go now, for as long as `seconds`, and the
// planet that would catch it, if any. Takes the planets to stand still, which the
// first ones do.
export function foresee(game, seconds = 1.5) {
  const c = { ...game.comet };
  const points = [];
  for (let t = 0; t < seconds; t += STEP) {
    for (let i = game.at + 1; i < game.planets.length; i++) {
      const p = game.planets[i];
      if (hypot(p.x - c.x, p.y - c.y) <= p.ring + CATCH_MARGIN) return { points, planet: p };
    }
    fall(game, c, STEP);
    points.push([c.x, c.y]);
  }
  return { points, planet: null };
}

function flight(game, dt, events) {
  const c = game.comet;
  let nearest = Infinity;
  let ahead = false;

  for (let i = game.at + 1; i < game.planets.length; i++) {
    const p = game.planets[i];
    const dx = p.x - c.x;
    const dy = p.y - c.y;
    const dist = hypot(dx, dy);
    if (dist <= p.ring + CATCH_MARGIN) return caught(game, i, events);
    if (dx * cos(c.heading) + dy * sin(c.heading) > 0 && aim(game, p) < 3) ahead = true;
    nearest = Math.min(nearest, dist / p.ring);
  }

  fall(game, c, dt);

  if (!ahead && nearest > NEAR) {
    game.phase = "lost";
    game.lostAt = game.time;
    events.push({ type: "lost", score: game.score });
  }
}

function caught(game, i, events) {
  const c = game.comet;
  const p = game.planets[i];
  const dx = c.x - p.x;
  const dy = c.y - p.y;
  const dist = hypot(dx, dy);
  const cross = dx * sin(c.heading) - dy * cos(c.heading);
  const graze = Math.abs(cross) / dist > GRAZE;
  const skipped = i - game.at - 1;
  const points = i > game.from ? i - Math.max(game.at, game.from) + (graze ? 1 : 0) : 0;

  game.phase = "orbit";
  game.at = i;
  game.turn = cross >= 0 ? 1 : -1;
  game.swept = 0;
  game.sweptFrom = atan2(dy, dx);
  game.sinceCatch = 0;
  game.score += points;
  if (points) game.catches += 1;
  if (points && graze) game.grazes += 1;
  while (game.planets.length < i + 4) addPlanet(game);
  events.push({ type: "catch", planet: p, graze, skipped, points });
}

// Moves the game on by one fixed step and returns what happened in it.
export function step(game, dt = STEP) {
  const events = [];
  game.time += dt;
  movePlanets(game);
  if (game.phase === "orbit") orbit(game, dt, events);
  else if (game.phase === "flight") flight(game, dt, events);
  else {
    game.comet.x += cos(game.comet.heading) * game.comet.speed * dt;
    game.comet.y += sin(game.comet.heading) * game.comet.speed * dt;
  }
  return events;
}

// Plays by itself behind the title. Also how the tests know each planet can be
// reached.
export function shouldRelease(game, minTurns = 0.55) {
  return game.phase === "orbit" && game.swept > minTurns * TAU && aim(game) < 0.35;
}
