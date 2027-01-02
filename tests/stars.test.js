// Life stars: when a trip earns them, and carrying on after the comet is lost. With
// REDIS_URL set, Redis is the store.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import WebSocket from "ws";
import { startServer } from "../server/index.js";
import { createMemoryStore } from "../server/memory.js";
import { createRedisStore } from "../server/redis.js";
import { aim, carryOn, createGame, release, shouldRelease, step } from "../src/engine.js";
import { headingOf, replay } from "../src/replay.js";
import { earned, mark, starPlanet } from "../src/stars.js";

const open = [];
after(async () => {
  for (const close of open.reverse()) await close();
});

// Flies until `goals[0]` and loses the comet, then carries on until `goals[1]`.
function fly(seed, goals) {
  const game = createGame({ seed, heading: headingOf(true) });
  const run = { seed, wide: true, start: -1, releases: [], lives: [] };
  const ends = [];
  for (let now = 0; now < 400000; now++) {
    const away = game.planets.slice(game.at + 1).every((p) => aim(game, p) === Infinity);
    if ((game.score >= goals[ends.length] ? away : shouldRelease(game)) && release(game)) run.releases.push(now);
    if (!step(game).some((e) => e.type === "lost")) continue;
    ends.push({ step: now + 1, releases: run.releases.length, score: game.score });
    if (ends.length === goals.length) return { run, ends, game };
    assert.ok(carryOn(game));
    run.lives.push(now + 1);
  }
  throw new Error("never lost");
}

test("the first star comes between 26 and 34, and the others at 60, 90 and so on", () => {
  const firsts = new Set(Array.from({ length: 500 }, (_, seed) => mark(1, seed)));
  assert.deepEqual([...firsts].sort((a, b) => a - b), [26, 27, 28, 29, 30, 31, 32, 33, 34]);
  for (let seed = 0; seed < 50; seed++) {
    assert.deepEqual([25, 34, 59, 60, 90, 120].map((score) => earned(score, seed)), [0, 1, 1, 2, 3, 4]);
  }
});

test("the marked planet is the one that brings the star", () => {
  for (let seed = 1; seed <= 20; seed++) {
    const game = createGame({ seed });
    let marked = -1;
    while (earned(game.score, seed) < 1) {
      if (shouldRelease(game)) release(game);
      const before = starPlanet(game);
      if (step(game).some((e) => e.type === "catch") && before === game.at) marked = game.at;
    }
    // A graze can bring it a planet early.
    assert.ok(marked === game.at || game.grazes > 0, `seed ${seed}`);
  }
});

test("a trip that carries on is flown again to the same end", () => {
  for (let seed = 1; seed <= 25; seed++) {
    const { run, ends, game } = fly(seed, [8, 20]);
    const again = replay(run);
    assert.equal(again.score, game.score);
    assert.ok(ends[1].score > ends[0].score);
    assert.equal(again.stars, earned(game.score, seed) - 1);
    assert.equal(replay({ ...run, lives: [] }), null);
    assert.equal(replay({ ...run, lives: [run.lives[0] + 1] }), null);
    assert.equal(replay({ ...run, lives: [run.lives[0], run.lives[0] + 500] }), null);
  }
});

let spaces = 0;
async function serve({ servers = 1, scoresOnly = true, times = {} } = {}) {
  let ahead = 0;
  const now = () => Date.now() + ahead;
  let real;
  if (process.env.REDIS_URL) {
    const { Redis } = await import("ioredis");
    real = createRedisStore({ redis: new Redis(process.env.REDIS_URL), now, space: `stars-${process.pid}-${Date.now()}-${spaces++}` });
  } else real = createMemoryStore({ now });
  open.push(() => real.close());
  const urls = [];
  for (let i = 0; i < servers; i++) {
    const server = await startServer({ port: 0, store: { ...real, close: async () => {} }, now, scoresOnly, log: () => {}, limits: { visits: 1e6, joins: 1e6 }, times: { silence: 1e12, ...times } });
    open.push(() => server.close());
    urls.push(`ws://127.0.0.1:${server.port}/live`);
  }
  return { urls, url: urls[0], real, skip: (ms) => (ahead += ms) };
}

async function connect(url, hello = {}) {
  const socket = new WebSocket(url);
  const got = [];
  let code = null;
  socket.on("message", (data) => got.push(JSON.parse(data)));
  socket.on("close", (c) => (code = c));
  await new Promise((done, failed) => socket.once("open", done).once("error", failed));
  const say = (message) => socket.send(JSON.stringify(message));
  const until = async (type, from = 0) => {
    for (let i = 0; i < 400; i++) {
      const found = got.slice(from).find((m) => m.t === type);
      if (found) return found;
      await new Promise((done) => setTimeout(done, 10));
    }
    throw new Error(`no ${type} in ${JSON.stringify(got.slice(-3))}`);
  };
  const ask = (message, type) => {
    const from = got.length;
    say(message);
    return until(type, from);
  };
  say({ t: "hello", ...hello });
  return { socket, got, say, until, ask, get code() { return code; } };
}

async function begin(player, game, skip, flown) {
  player.say({ t: "start", game: game.id, wide: true, start: -1 });
  await player.ask({ t: "beat" }, "beat");
  skip((flown.ends.at(-1).step / 120) * 1000);
}
const part = (game, { run, ends }, i) => ({ t: "fly", game: game.id, from: 0, releases: run.releases.slice(0, ends[i].releases), step: ends[i].step, lives: run.lives.slice(0, i) });

for (const scoresOnly of [true, false]) {
  const kind = scoresOnly ? "scores only" : "live play";

  test(`${kind}: a star from this trip lets it carry on, and the score counts once, at the end`, async () => {
    const { url, real, skip } = await serve({ scoresOnly });
    const a = await connect(url);
    const { game } = await a.until("welcome");
    const { me } = await a.ask({ t: "join", name: "Asha" }, "joined");
    const flown = fly(game.seed, [36, 62]);
    await begin(a, game, skip, flown);
    assert.equal((await a.ask(part(game, flown, 0), "ask")).stars, 1);
    assert.deepEqual(await real.board(), []);
    const over = await a.ask(part(game, flown, 1), "over");
    assert.equal(over.score, flown.ends[1].score);
    assert.equal(over.me.stars, earned(over.score, game.seed) - 1);
    assert.equal((await real.about(me.id)).stars, over.me.stars);
    assert.deepEqual((await real.board()).map((p) => p.score), [over.score]);
    assert.equal(a.got.filter((m) => m.t === "ask").length, 1);
  });

  test(`${kind}: a saved star works once in a later trip, and no star means no carrying on`, async () => {
    const { url, real, skip } = await serve({ scoresOnly });
    const a = await connect(url);
    const { game } = await a.until("welcome");
    const { me } = await a.ask({ t: "join", name: "Asha" }, "joined");
    // Without a star, saying that they carried on ends the trip.
    const first = fly(game.seed, [8, 20]);
    await begin(a, game, skip, first);
    const over = await a.ask(part(game, first, 0), "over");
    assert.equal(over.score, first.ends[0].score);
    assert.equal(over.me.stars, 0);
    await real.land("gift", me.id, { score: 0, planets: 0, stars: 1 });

    const b = await connect(url);
    b.socket.close();
    const again = await connect(url, { token: a.got.find((m) => m.token).token });
    const welcome = await again.until("welcome");
    assert.equal(welcome.me.stars, 1);
    const second = fly(welcome.game.seed, [8, 20]);
    await begin(again, welcome.game, skip, second);
    assert.equal((await again.ask(part(welcome.game, second, 0), "ask")).stars, 1);
    const done = await again.ask(part(welcome.game, second, 1), "over");
    assert.equal(done.score, second.ends[1].score);
    assert.equal(done.me.stars, 0);
    assert.equal((await real.about(me.id)).stars, 0);
  });
}

test("nobody can carry on without a star by sending everything at once", async () => {
  const { url, real, skip } = await serve();
  const a = await connect(url);
  const { game } = await a.until("welcome");
  await a.ask({ t: "join", name: "Cheat" }, "joined");
  const flown = fly(game.seed, [8, 20]);
  await begin(a, game, skip, flown);
  const over = await a.ask(part(game, flown, 1), "over"); // it counts until the comet was lost
  assert.deepEqual([over.score, over.me.stars], [flown.ends[0].score, 0]);
  assert.deepEqual((await real.board()).map((p) => p.score), [flown.ends[0].score]);
});

test("saying no, saying nothing and leaving all end the trip with its score", async () => {
  const { url, real, skip } = await serve({ times: { ask: 150 } });
  const scores = [];
  for (const [name, way] of [["No", "done"], ["Silent", "wait"], ["Gone", "leave"]]) {
    const a = await connect(url);
    const { game } = await a.until("welcome");
    await a.ask({ t: "join", name }, "joined");
    const flown = fly(game.seed, [36]);
    await begin(a, game, skip, flown);
    await a.ask(part(game, flown, 0), "ask");
    if (way === "leave") a.socket.close();
    else {
      const over = way === "done" ? await a.ask({ t: "done", game: game.id }, "over") : await a.until("over");
      assert.equal(over.score, flown.ends[0].score);
      assert.equal(over.me.stars, 1);
    }
    scores.push([name, flown.ends[0].score]);
  }
  await new Promise((done) => setTimeout(done, 200));
  assert.deepEqual((await real.board()).map((p) => [p.name, p.score]).sort(), scores.sort());
});

test("a trip that carried on moves to another server, and its stars count once", async () => {
  const { urls, real, skip } = await serve({ servers: 2, times: { turn: 700 } });
  const a = await connect(urls[0]);
  const { game } = await a.until("welcome");
  const { token, me } = await a.ask({ t: "join", name: "Mover" }, "joined");
  const flown = fly(game.seed, [36, 62]);
  await begin(a, game, skip, flown);
  await a.ask(part(game, flown, 0), "ask");
  a.say({ ...part(game, flown, 0), lives: flown.run.lives });
  await a.until("turn");
  const b = await connect(urls[1], { token, game: game.id });
  assert.equal((await b.until("welcome")).game.id, game.id);
  b.say({ t: "start", game: game.id, wide: true, start: -1 });
  const over = await b.ask(part(game, flown, 1), "over");
  assert.equal(over.score, flown.ends[1].score);
  // The first server still knows the trip, and can't count it again.
  const same = await a.ask(part(game, flown, 1), "over");
  assert.deepEqual([same.score, same.me.stars], [over.score, over.me.stars]);
  assert.equal((await real.about(me.id)).stars, over.me.stars);
});

test("a page with older rules is turned away", async () => {
  const { url } = await serve();
  const old = await connect(url, { v: 1 });
  for (let i = 0; i < 100 && old.code === null; i++) await new Promise((done) => setTimeout(done, 10));
  assert.equal(old.code, 4002);
});
