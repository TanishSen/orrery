// The rules of the game. Nothing in here draws, plays sound or reads the page,
// so every rule can be tested on its own.

export const STEP = 1 / 120;
export const TURNS = 3;

const TAU = Math.PI * 2;
const CATCH_MARGIN = 14; // a planet catches a little outside its ring
const WELL = 1.9; // gravity reaches this many ring radii
const PULL = 1.1; // how fast gravity can turn the comet, in radians a second
const STEER = 9; // how eagerly a caught comet settles on its ring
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
  const k = 1 - Math.exp(-n / 14);
  return {
    ring: 100 - 28 * k,
    speed: 235 + 145 * k,
    gap: 270 + 40 * k,
    sway: n < 8 ? 0 : 44 * (1 - Math.exp(-(n - 7) / 12)),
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
    x = last.homeX + Math.cos(a) * gap;
    y = last.homeY + Math.sin(a) * gap;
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
    swayX: Math.cos(swayAngle),
    swayY: Math.sin(swayAngle),
    phase: rand() * TAU,
    look: rand(),
  });
}

export function createGame({ seed = 1, heading = -Math.PI / 2, demo = false } = {}) {
  const rand = random(seed);
  const game = {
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
  game.comet.x = p.x + Math.cos(start) * p.ring;
  game.comet.y = p.y + Math.sin(start) * p.ring;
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

const angleFrom = (p, c) => Math.atan2(c.y - p.y, c.x - p.x);

function movePlanets(game) {
  for (let i = Math.max(0, game.at - 1); i < game.planets.length; i++) {
    const p = game.planets[i];
    if (!p.sway) continue;
    const s = Math.sin(game.time * 0.9 + p.phase) * p.sway;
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

// How far the comet's straight path would pass from planet `p`, as a share of
// its ring. Infinity when the planet is behind the comet.
export function aim(game, p = game.planets[game.at + 1]) {
  const { x, y, heading } = game.comet;
  const dx = p.x - x;
  const dy = p.y - y;
  const cos = Math.cos(heading);
  const sin = Math.sin(heading);
  if (dx * cos + dy * sin <= 0) return Infinity;
  return Math.abs(dx * sin - dy * cos) / p.ring;
}

function orbit(game, dt, events) {
  const c = game.comet;
  const p = game.planets[game.at];
  const dx = c.x - p.x;
  const dy = c.y - p.y;
  const dist = Math.hypot(dx, dy) || 1;
  const angle = Math.atan2(dy, dx);

  // Aim along the ring, leaning in or out by however far off the ring it is.
  const lean = Math.atan((3 * (dist - p.ring)) / p.ring);
  const want = angle + game.turn * (Math.PI / 2 + lean);
  c.heading += (game.turn * c.speed * dt) / dist;
  c.heading += wrap(want - c.heading) * (1 - Math.exp(-STEER * dt));
  c.x += Math.cos(c.heading) * c.speed * dt;
  c.y += Math.sin(c.heading) * c.speed * dt;

  const moved = wrap(Math.atan2(c.y - p.y, c.x - p.x) - angle) * game.turn;
  game.swept += Math.max(0, moved);
  game.sinceCatch += dt;
  if (game.at > game.from && game.swept >= TURNS * TAU) {
    game.phase = "flight";
    events.push({ type: "slip" });
  }
}

function flight(game, dt, events) {
  const c = game.comet;
  let nearest = Infinity;
  let ahead = false;

  for (let i = game.at + 1; i < game.planets.length; i++) {
    const p = game.planets[i];
    const dx = p.x - c.x;
    const dy = p.y - c.y;
    const dist = Math.hypot(dx, dy);
    if (dist <= p.ring + CATCH_MARGIN) return caught(game, i, events);
    if (dx * Math.cos(c.heading) + dy * Math.sin(c.heading) > 0 && aim(game, p) < 3) ahead = true;
    nearest = Math.min(nearest, dist / p.ring);
    if (dist < p.ring * WELL) {
      const off = wrap(Math.atan2(dy, dx) - c.heading);
      const reach = PULL * dt * (1 - dist / (p.ring * WELL)) * 2;
      c.heading += Math.max(-reach, Math.min(reach, off));
    }
  }

  c.x += Math.cos(c.heading) * c.speed * dt;
  c.y += Math.sin(c.heading) * c.speed * dt;

  if (!ahead && nearest > WELL) {
    game.phase = "lost";
    events.push({ type: "lost", score: game.score });
  }
}

function caught(game, i, events) {
  const c = game.comet;
  const p = game.planets[i];
  const dx = c.x - p.x;
  const dy = c.y - p.y;
  const dist = Math.hypot(dx, dy);
  const cross = dx * Math.sin(c.heading) - dy * Math.cos(c.heading);
  const graze = Math.abs(cross) / dist > GRAZE;
  const skipped = i - game.at - 1;
  const points = i > game.from ? i - Math.max(game.at, game.from) + (graze ? 1 : 0) : 0;

  game.phase = "orbit";
  game.at = i;
  game.turn = cross >= 0 ? 1 : -1;
  game.swept = 0;
  game.sweptFrom = Math.atan2(dy, dx);
  game.sinceCatch = 0;
  game.score += points;
  if (points) game.catches += 1;
  if (points && graze) game.grazes += 1;
  c.speed = difficulty(level(game, i)).speed;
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
    game.comet.x += Math.cos(game.comet.heading) * game.comet.speed * dt;
    game.comet.y += Math.sin(game.comet.heading) * game.comet.speed * dt;
  }
  return events;
}

// Plays by itself behind the title. Also how the tests know each planet can be
// reached.
export function shouldRelease(game, minTurns = 0.55) {
  return game.phase === "orbit" && game.swept > minTurns * TAU && aim(game) < 0.35;
}
