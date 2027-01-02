// The server with nothing but the board: no live play, and a store that is asked as
// little as possible. With REDIS_URL set, Redis is the store.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import WebSocket from "ws";
import { startServer } from "../server/index.js";
import { createMemoryStore } from "../server/memory.js";
import { createRedisStore } from "../server/redis.js";
import { RULES, VERSION } from "../server/versions.js";
import * as engine3 from "../server/past/3/engine.js";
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
async function serve({ servers = 1, times = {}, rules } = {}) {
  let ahead = 0;
  const now = () => Date.now() + ahead;
  const real = await makeStore(now);
  const asked = [];
  const store = Object.fromEntries(Object.keys(real).map((name) => [name, (...args) => (asked.push(name), real[name].apply(real, args))]));
  store.close = async () => {};
  open.push(() => real.close());
  const urls = [];
  for (let i = 0; i < servers; i++) {
    const server = await startServer({ port: 0, store, now, rules, scoresOnly: true, log: () => {}, limits: { visits: 1e6, joins: 1e6 }, times: { silence: 1e12, ...times } });
    open.push(() => server.close());
    urls.push(`ws://127.0.0.1:${server.port}/live`);
  }
  return { url: urls[0], urls, real, asked, skip: (ms) => (ahead += ms) };
}

async function connect(url, { token, game, v } = {}) {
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
  say({ t: "hello", token, game, v });
  const welcome = await until("welcome");
  const ask = (message, type) => {
    const from = got.length;
    say(message);
    return until(type, from);
  };
  return { socket, got, say, until, ask, welcome, join: (name) => ask({ t: "join", name }, "joined") };
}

// Flies a whole game, and moves the clock on by as long as it took.
async function trip(player, game, skip, goal, { rules, v } = {}) {
  const { run, news, steps } = fly({ seed: game.seed, goal, rules });
  player.say({ t: "start", game: game.id, wide: run.wide, start: run.start, v });
  await player.ask({ t: "beat" }, "beat");
  skip((steps / 120) * 1000);
  const from = player.got.length;
  player.say({ t: "fly", game: game.id, from: 0, releases: run.releases, step: news.at(-1).step });
  const over = await player.until("over", from);
  assert.equal(over.score, news.at(-1).score);
  return over;
}

const writes = (asked) => asked.filter((name) => !["changes", "board", "everybody", "place", "key", "who", "check", "about"].includes(name));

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

test("a trip that doesn't reach the board is written down in one go, and asks for nothing else", async () => {
  const { url, real, asked, skip } = await serve();
  for (let i = 0; i < 10; i++) {
    await real.register({ id: `p${i}`, token: `t${i}`, name: `P ${i}`, nameId: `p${i}` });
    await real.land(`t${i}`, `p${i}`, { score: 40 + i, planets: 30 });
  }
  const a = await connect(url);
  await a.join("Low");
  asked.length = 0;
  let game = a.welcome.game;
  let best = 0;
  for (let i = 0; i < 4; i++) {
    const over = await trip(a, game, skip, 4 + (i % 2) * 3);
    best = Math.max(best, over.score);
    game = over.next;
  }
  assert.deepEqual(asked.filter((name) => name !== "changes"), Array(4).fill("land"));
  assert.equal((await real.everybody(0)).players.at(-1).score, best);
});

test("everybody who scored is on the list, which comes in pieces and is read once for all", async () => {
  const { url, real, asked, skip } = await serve();
  for (let i = 0; i < 120; i++) {
    await real.register({ id: `p${i}`, token: `t${i}`, name: `P ${i}`, nameId: `p${i}` });
    if (i) await real.land(`t${i}`, `p${i}`, { score: 1000 - i, planets: 30 });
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

test("a worse trip than the best one changes nothing", async () => {
  const { url, real, asked, skip } = await serve();
  const a = await connect(url);
  await a.join("Twice");
  const first = await trip(a, a.welcome.game, skip, 9);
  asked.length = 0;
  const second = await trip(a, first.next, skip, 3);
  assert.ok(second.score < first.score);
  assert.equal(second.me.best, first.score);
  assert.deepEqual(writes(asked), ["land"]);
  assert.equal((await real.board())[0].score, first.score);
});

test("looking on and flying ask nothing, and the board is read once a minute at most", async () => {
  const { url, asked, skip } = await serve({ times: { refresh: 20 } });
  const all = await Promise.all(Array.from({ length: 8 }, () => connect(url)));
  assert.deepEqual(asked, ["key", "changes", "board"]);
  await new Promise((done) => setTimeout(done, 200));
  assert.equal(asked.length, 3);
  skip(61_000);
  await connect(url);
  assert.deepEqual(asked, ["key", "changes", "board", "changes"]); // nothing changed, so it isn't read again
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

// What a page does while nobody sees who else is playing: it hangs up, flies, and comes back.
const handIn = (player, game, run, steps) => {
  const from = player.got.length;
  player.say({ t: "start", game: game.id, wide: run.wide, start: run.start });
  player.say({ t: "fly", game: game.id, from: 0, releases: run.releases, step: steps });
  return (type) => player.until(type, from);
};

test("a page may hang up while it flies, and hands the whole trip in at any server", async () => {
  const { urls, real, asked, skip } = await serve({ servers: 2 });
  const a = await connect(urls[0]);
  assert.equal(a.welcome.brief, true);
  const { token, me } = await a.join("Brief");
  const { game } = a.welcome;
  a.socket.close();
  const { run, news, steps } = fly({ seed: game.seed, goal: 12 });
  skip((steps / 120) * 1000);
  asked.length = 0;
  const b = await connect(urls[1], { token, game: game.id });
  assert.equal(b.welcome.game.id, game.id);
  const over = await handIn(b, game, run, news.at(-1).step)("over");
  assert.deepEqual([over.score, over.me.id, over.me.rank], [news.at(-1).score, me.id, 1]);
  assert.deepEqual(asked.filter((name) => !["changes", "board"].includes(name)), ["who", "key", "land"]);

  // The answer may not have reached it. Whoever it asks, the trip is over and counts once.
  const better = fly({ seed: game.seed, goal: 20 });
  skip((better.steps / 120) * 1000);
  for (const url of [urls[0], urls[1]]) {
    const c = await connect(url, { token, game: game.id });
    const score = c.welcome.over?.score ?? (await handIn(c, game, better.run, better.news.at(-1).step)("over")).score;
    assert.equal(score, over.score);
  }
  assert.equal((await real.about(me.id)).best, over.score);
});

test("a ticket is only good if it was made here, for a day, and for one player", async () => {
  const { url, real, skip } = await serve();
  const a = await connect(url);
  await a.join("First");
  const { game } = a.welcome;
  const bent = `${game.id.slice(0, -1)}${game.id.endsWith("A") ? "B" : "A"}`;
  for (const id of [bent, "x".repeat(32), "", 7, null, game.id.slice(1)]) assert.notEqual((await connect(url, { game: id })).welcome.game.id, id);
  const { run, news, steps } = fly({ seed: game.seed, goal: 5 });
  skip((steps / 120) * 1000);
  assert.equal((await handIn(a, game, run, news.at(-1).step)("over")).score, news.at(-1).score);
  const b = await connect(url, { game: game.id });
  assert.notEqual(b.welcome.game.id, game.id);
  await b.join("Second");
  const late = b.welcome.game;
  skip(25 * 60 * 60_000);
  await b.ask({ t: "beat" }, "beat");
  const flown = fly({ seed: late.seed, goal: 5 });
  await handIn(b, late, flown.run, flown.news.at(-1).step)("void");
  assert.deepEqual((await real.board()).map((p) => p.name), ["First"]);
});

test("trips flown by the rules before the newest ones still count", async () => {
  const before = { ...RULES[VERSION], Trip: class extends RULES[VERSION].Trip {} };
  const { url, real, skip } = await serve({ rules: { ...RULES, [VERSION - 1]: before } });
  for (const [name, v] of [["New", VERSION], ["Old", VERSION - 1]]) {
    const a = await connect(url, { v });
    await a.join(name);
    await trip(a, a.welcome.game, skip, 6);
  }
  assert.deepEqual((await real.board()).map((p) => p.name).sort(), ["New", "Old"]);
  const older = new WebSocket(url);
  older.on("open", () => older.send(JSON.stringify({ t: "hello", v: VERSION - 2 })));
  assert.equal(await new Promise((done) => older.once("close", done)), 4002);
});

// The server as it is, and trips as version 3 really flew them. `trip` fails if the
// score the server works out is any other.
test("a trip flown by version 3 counts, from an old app or saved before an update", async () => {
  const { url, real, skip } = await serve();
  const app = await connect(url, { v: 3 });
  await app.join("Old App");
  await trip(app, app.welcome.game, skip, 20, { rules: engine3 });
  const updated = await connect(url);
  await updated.join("Updated");
  await trip(updated, updated.welcome.game, skip, 20, { rules: engine3, v: 3 });
  assert.deepEqual((await real.board()).map((p) => p.name).sort(), ["Old App", "Updated"]);
});

test("a name can be reported by a player, and a removed one is not offered with a number", async () => {
  const { url, real } = await serve();
  const a = await connect(url);
  const { me } = await a.join("Badly Named");
  const b = await connect(url);
  b.say({ t: "report", id: me.id, why: "rude" }); // nobody yet, so nobody listens
  await b.join("Ravi");
  assert.deepEqual(await real.reports(), []);
  assert.deepEqual(await b.ask({ t: "report", id: me.id, why: "rude" }, "reported"), { t: "reported", id: me.id });
  const [{ name, whys }] = await real.reports();
  assert.deepEqual([name, whys], ["Badly Named", ["rude"]]);
  for (let i = 0; i < 9; i++) await b.ask({ t: "report", id: "nobody", why: "rude" }, "reported");
  assert.ok((await b.ask({ t: "report", id: "nobody", why: "rude" }, "reported")).problem);
  await real.remove("badly named");
  const c = await connect(url);
  const { problem, other } = await c.ask({ t: "join", name: "Badly Named" }, "refused");
  assert.deepEqual([problem, other], ["Pick another name.", undefined]);
  for (const wrong of [{ id: 7, why: "rude" }, { id: me.id, why: "boring" }, { id: "x".repeat(41), why: "rude" }, {}, { id: me.id }]) b.say({ t: "report", ...wrong });
  await new Promise((done) => b.socket.once("close", done));
});

test("the board can be read without a connection", async () => {
  const { url, real } = await serve();
  await real.register({ id: "p", token: "t", name: "Asha", nameId: "asha" });
  await real.land("t", "p", { score: 9, planets: 8 });
  const response = await fetch(url.replace("ws:", "http:").replace("/live", "/board"));
  assert.deepEqual(await response.json(), { players: [{ id: "p", name: "Asha", score: 9, planets: 8 }] });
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
