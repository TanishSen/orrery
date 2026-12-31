// The server with nothing but the board: no live play, and a store that is asked as
// little as possible. With REDIS_URL set, Redis is the store.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import WebSocket from "ws";
import { startServer } from "../server/index.js";
import { createMemoryStore } from "../server/memory.js";
import { createRedisStore } from "../server/redis.js";
import { fly } from "./fly.js";

const { REDIS_URL } = process.env;
const open = [];
after(async () => {
  for (const close of open.reverse()) await close();
});

let spaces = 0;
async function makeStore(now) {
  if (!REDIS_URL) return createMemoryStore({ now });
  const { Redis } = await import("ioredis");
  return createRedisStore({ redis: new Redis(REDIS_URL), now, space: `scores-${process.pid}-${Date.now()}-${spaces++}` });
}

// Servers that share a store, and what they asked it for.
async function serve({ servers = 1, times = {} } = {}) {
  let ahead = 0;
  const now = () => Date.now() + ahead;
  const real = await makeStore(now);
  const asked = [];
  const store = Object.fromEntries(Object.keys(real).map((name) => [name, (...args) => (asked.push(name), real[name].apply(real, args))]));
  store.close = async () => {};
  open.push(() => real.close());
  const urls = [];
  for (let i = 0; i < servers; i++) {
    const server = await startServer({ port: 0, store, now, scoresOnly: true, log: () => {}, limits: { visits: 1e6, joins: 1e6 }, times: { silence: 1e12, ...times } });
    open.push(() => server.close());
    urls.push(`ws://127.0.0.1:${server.port}/live`);
  }
  return { url: urls[0], urls, real, asked, skip: (ms) => (ahead += ms) };
}

async function connect(url, { token, game } = {}) {
  const socket = new WebSocket(url);
  const got = [];
  const say = (message) => socket.send(JSON.stringify(message));
  socket.on("message", (data) => got.push(JSON.parse(data)));
  const until = async (type, from = 0) => {
    for (let i = 0; i < 400; i++) {
      const found = got.slice(from).find((m) => m.t === type);
      if (found) return found;
      await new Promise((done) => setTimeout(done, 10));
    }
    throw new Error(`no ${type} in ${JSON.stringify(got.slice(-3))}`);
  };
  await new Promise((done, failed) => socket.once("open", done).once("error", failed));
  say({ t: "hello", token, game });
  const welcome = await until("welcome");
  const ask = (message, type) => {
    const from = got.length;
    say(message);
    return until(type, from);
  };
  return { socket, got, say, until, ask, welcome, join: (name) => ask({ t: "join", name }, "joined") };
}

// Flies a whole game, and moves the clock on by as long as it took.
async function trip(player, game, skip, goal) {
  const { run, news, steps } = fly({ seed: game.seed, goal });
  player.say({ t: "start", game: game.id, wide: run.wide, start: run.start });
  await player.ask({ t: "beat" }, "beat");
  skip((steps / 120) * 1000);
  const from = player.got.length;
  player.say({ t: "fly", game: game.id, from: 0, releases: run.releases, step: news.at(-1).step });
  const over = await player.until("over", from);
  assert.equal(over.score, news.at(-1).score);
  return over;
}

const writes = (asked) => asked.filter((name) => !["changes", "board", "everybody", "place", "find", "about", "trip"].includes(name));

test("a score that reaches the board is kept, and everybody here is shown it", async () => {
  const { url, real, skip } = await serve();
  const other = await connect(url);
  const a = await connect(url);
  const { me } = await a.join("Asha");
  const over = await trip(a, a.welcome.game, skip, 6);
  assert.equal(over.me.rank, 1);
  assert.equal(over.me.rankToday, null);
  const seen = await other.until("board");
  assert.deepEqual(seen.players.map((p) => [p.id, p.score]), [[me.id, over.score]]);
  assert.deepEqual((await real.board()).map((p) => [p.name, p.score]), [["Asha", over.score]]);
});

test("a best score that doesn't reach the board is written down once, and asks for nothing else", async () => {
  const { url, real, asked, skip } = await serve();
  for (let i = 0; i < 10; i++) {
    await real.register({ id: `p${i}`, token: `t${i}`, name: `P ${i}`, nameId: `p${i}` });
    await real.record(`p${i}`, { score: 40 + i, planets: 30 });
  }
  const a = await connect(url);
  await a.join("Low");
  asked.length = 0;
  let game = a.welcome.game;
  let best = 0;
  let bests = 0;
  for (let i = 0; i < 4; i++) {
    const over = await trip(a, game, skip, 4 + (i % 2) * 3);
    if (over.score > best) bests++;
    best = Math.max(best, over.score);
    game = over.next;
  }
  assert.deepEqual(asked.filter((name) => name !== "changes"), Array(bests).fill("record"));
  assert.ok(bests < 4);
  assert.equal((await real.everybody(0)).players.at(-1).score, best);
});

test("everybody who scored is on the list, which comes in pieces and is read once for all", async () => {
  const { url, real, asked, skip } = await serve();
  for (let i = 0; i < 120; i++) {
    await real.register({ id: `p${i}`, token: `t${i}`, name: `P ${i}`, nameId: `p${i}` });
    if (i) await real.record(`p${i}`, { score: 1000 - i, planets: 30 });
  }
  const watcher = await connect(url);
  const a = await connect(url);
  assert.equal(a.welcome.everybody, true);
  const { me } = await a.join("Low");
  const none = await a.ask({ t: "everybody", from: 0 }, "everybody");
  assert.deepEqual([none.total, none.place, none.players.length], [119, null, 50]); // no score, so not on it
  const over = await trip(a, a.welcome.game, skip, 4);
  asked.length = 0;
  const first = await a.ask({ t: "everybody", from: 0 }, "everybody");
  assert.deepEqual([first.from, first.total, first.place, first.players[0].name], [0, 120, 120, "P 1"]);
  const last = await a.ask({ t: "everybody", from: 100 }, "everybody");
  assert.equal(last.players.length, 20);
  assert.deepEqual(last.players.at(-1), { id: me.id, name: "Low", score: over.score, planets: last.players.at(-1).planets });
  const beyond = await a.ask({ t: "everybody", from: 5000 }, "everybody");
  assert.deepEqual([beyond.total, beyond.players], [120, []]);
  assert.equal((await watcher.ask({ t: "everybody", from: 0 }, "everybody")).place, null);
  await watcher.ask({ t: "everybody", from: 100 }, "everybody");
  assert.deepEqual(asked, ["everybody", "place", "everybody"]);
  await a.ask({ t: "join", name: "Lower" }, "joined"); // what changes here is seen at once
  assert.equal((await a.ask({ t: "everybody", from: 100 }, "everybody")).players.at(-1).name, "Lower");
  assert.ok(!JSON.stringify(a.got).includes("nameId"));
});

test("a piece of the list that can't be read doesn't end the line", async () => {
  const { url, real, skip } = await serve();
  const a = await connect(url);
  const { everybody } = real;
  real.everybody = async () => { throw new Error("no answer"); };
  assert.equal((await a.ask({ t: "everybody", from: 0 }, "everybody")).stale, true);
  real.everybody = everybody;
  skip(1);
  assert.equal((await a.ask({ t: "everybody", from: 0 }, "everybody")).total, 0);
  for (let i = 0; i < 5; i++) a.say({ t: "everybody", from: [7, -50, 1.5, "0", null][i] });
  await new Promise((done) => a.socket.once("close", done));
});

test("a worse trip than the best one isn't written down", async () => {
  const { url, real, asked, skip } = await serve();
  const a = await connect(url);
  await a.join("Twice");
  const first = await trip(a, a.welcome.game, skip, 9);
  asked.length = 0;
  const second = await trip(a, first.next, skip, 3);
  assert.ok(second.score < first.score);
  assert.equal(second.me.best, first.score);
  assert.deepEqual(writes(asked), []);
  assert.equal((await real.board())[0].score, first.score);
});

test("looking on and flying ask nothing, and the board is read once a minute at most", async () => {
  const { url, asked, skip } = await serve({ times: { refresh: 20 } });
  const all = await Promise.all(Array.from({ length: 8 }, () => connect(url)));
  assert.deepEqual(asked, ["changes", "board"]);
  await new Promise((done) => setTimeout(done, 200));
  assert.equal(asked.length, 2);
  skip(61_000);
  await connect(url);
  assert.deepEqual(asked, ["changes", "board", "changes"]); // nothing changed, so it isn't read again
  assert.ok(all.every((c) => !c.got.some((m) => m.t === "live" || m.t === "rank")));
});

test("a trip goes on at another server when the first one asks to move", async () => {
  const { urls, skip } = await serve({ servers: 2, times: { turn: 500 } });
  const a = await connect(urls[0]);
  const { token } = await a.join("Mover");
  const { game } = a.welcome;
  const { run, news, steps } = fly({ seed: game.seed, goal: 7 });
  a.say({ t: "start", game: game.id, wide: run.wide, start: run.start });
  await a.ask({ t: "beat" }, "beat");
  skip((steps / 120) * 1000);
  const mid = news[Math.floor(news.length / 2)];
  a.say({ t: "fly", game: game.id, from: 0, releases: run.releases.slice(0, mid.releases), step: mid.step });
  await a.until("turn");
  const b = await connect(urls[1], { token, game: game.id });
  assert.equal(b.welcome.game.id, game.id);
  b.say({ t: "start", game: game.id, wide: run.wide, start: run.start });
  a.socket.close();
  b.say({ t: "fly", game: game.id, from: 0, releases: run.releases, step: news.at(-1).step });
  const over = await b.until("over");
  assert.equal(over.score, news.at(-1).score);
  assert.equal(over.me.rank, 1);
});

test("a player is known again on another server, and can be forgotten", async () => {
  const { urls, real, skip } = await serve({ servers: 2 });
  const a = await connect(urls[0]);
  const { token } = await a.join("Known");
  const { score } = await trip(a, a.welcome.game, skip, 5);
  const b = await connect(urls[1], { token });
  assert.equal(b.welcome.me.name, "Known");
  assert.equal(b.welcome.me.best, score);
  await b.ask({ t: "forget" }, "forgotten");
  assert.deepEqual(await real.board(), []);
  // The first server hasn't heard, and still can't bring them back.
  const from = a.got.length;
  const game = a.got.findLast((m) => m.next).next;
  const { run, news, steps } = fly({ seed: game.seed, goal: 12 });
  a.say({ t: "start", game: game.id, wide: run.wide, start: run.start });
  await a.ask({ t: "beat" }, "beat");
  skip((steps / 120) * 1000);
  a.say({ t: "fly", game: game.id, from: 0, releases: run.releases, step: news.at(-1).step });
  await a.until("void", from);
  assert.deepEqual(await real.board(), []);
});

test("a trip that can't have been flown yet, or was used before, doesn't count", async () => {
  const { url, real, skip } = await serve();
  const a = await connect(url);
  await a.join("Hasty");
  const { game } = a.welcome;
  const { run, news, steps } = fly({ seed: game.seed, goal: 12 });
  a.say({ t: "start", game: game.id, wide: run.wide, start: run.start });
  a.say({ t: "fly", game: game.id, from: 0, releases: run.releases, step: news.at(-1).step });
  await a.until("wait");
  assert.deepEqual(await real.board(), []);
  skip((steps / 120) * 1000);
  a.say({ t: "fly", game: game.id, from: 0, releases: run.releases, step: news.at(-1).step });
  await a.until("over");
  const from = a.got.length;
  a.say({ t: "start", game: game.id, wide: run.wide, start: run.start });
  await a.ask({ t: "beat" }, "beat");
  assert.ok(!a.got.slice(from).some((m) => m.t === "over"));
});
