// The same player on several devices: a PIN lets them in, and nobody else. With
// REDIS_URL set, Redis is the store.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import WebSocket from "ws";
import { startServer } from "../server/index.js";
import { createMemoryStore } from "../server/memory.js";
import { matches, scramble } from "../server/pins.js";
import { createRedisStore } from "../server/redis.js";
import { createSparingStore } from "../server/sparing.js";
import { pinProblem } from "../src/pins.js";

const PIN = "482915";
const open = [];
after(async () => {
  for (const close of open.reverse()) await close();
});

let spaces = 0;
async function serve({ servers = 1, scoresOnly = true, limits = {} } = {}) {
  let ahead = 0;
  const now = () => Date.now() + ahead;
  let real;
  let raw = async () => "";
  if (process.env.REDIS_URL) {
    const { Redis } = await import("ioredis");
    const redis = new Redis(process.env.REDIS_URL);
    const space = `pins-${process.pid}-${Date.now()}-${spaces++}`;
    real = createRedisStore({ redis, now, space });
    // Everything the database holds, as text.
    raw = async () => {
      const all = [];
      for (const key of await redis.keys(`${space}:*`)) {
        const type = await redis.type(key);
        all.push(key, JSON.stringify(type === "hash" ? await redis.hgetall(key) : type === "zset" ? await redis.zrange(key, 0, -1) : await redis.get(key)));
      }
      return all.join("\n");
    };
  } else real = createMemoryStore({ now });
  open.push(() => real.close());
  const urls = [];
  for (let i = 0; i < servers; i++) {
    const server = await startServer({ port: 0, store: { ...real, close: async () => {} }, now, scoresOnly, log: () => {}, limits: { visits: 1e6, joins: 1e6, signins: 1e6, ...limits }, times: { silence: 1e12 } });
    open.push(() => server.close());
    urls.push(`ws://127.0.0.1:${server.port}/live`);
  }
  return { urls, url: urls[0], real, raw, skip: (ms) => (ahead += ms) };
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
    for (let i = 0; i < 500; i++) {
      const found = got.slice(from).find((m) => m.t === type);
      if (found) return found;
      await new Promise((done) => setTimeout(done, 10));
    }
    throw new Error(`no ${type} in ${JSON.stringify(got.slice(-3))}`);
  };
  const ask = (message, type = message.t) => {
    const from = got.length;
    say(message);
    return until(type, from);
  };
  say({ t: "hello", ...hello });
  await until("welcome");
  return { socket, got, say, until, ask, me: got[0].me, get code() { return code; } };
}

async function owner(url, name = "Asha", pin = PIN) {
  const a = await connect(url);
  const { me, token } = await a.ask({ t: "join", name }, "joined");
  assert.equal(me.pin, false);
  if (pin) assert.equal((await a.ask({ t: "pin", pin })).me.pin, true);
  return { a, id: me.id, token };
}

test("easy PINs are refused, and others are not", () => {
  for (const pin of ["", "12345", "1234567", "12345a", "١٢٣٤٥٦", "000000", "123456", "654321", "121212", "111222", "123123", "112233", 482915, null, ["482915"], { length: 6 }]) {
    assert.ok(pinProblem(pin), JSON.stringify(pin));
  }
  for (const pin of [PIN, "090314", "135790", "271828"]) assert.equal(pinProblem(pin), "");
});

test("a kept PIN can't be read, and the same PIN looks different each time", async () => {
  const [a, b] = await Promise.all([scramble(PIN), scramble(PIN)]);
  assert.notEqual(a, b);
  assert.ok(!a.includes(PIN));
  assert.deepEqual(await Promise.all([matches(PIN, a), matches("482916", a), matches(PIN, null), matches(PIN, ""), matches(PIN, ".")]), [true, false, false, false, false]);
});

for (const scoresOnly of [true, false]) {
  const kind = scoresOnly ? "scores only" : "live play";

  test(`${kind}: name and PIN let the same player in on another device`, async () => {
    const { urls, real, raw } = await serve({ servers: 2, scoresOnly });
    const { a, id, token } = await owner(urls[0], "Asha Rao");
    await real.record(id, { score: 31, planets: 20 });
    await real.addStars(id, 2);
    const b = await connect(urls[1]);
    const { me, token: second } = await b.ask({ t: "signin", name: " asha  RAO", pin: PIN });
    assert.deepEqual([me.id, me.name, me.best, me.stars, me.pin], [id, "Asha Rao", 31, 2, true]);
    assert.notEqual(second, token);
    // Both go on working after a reload.
    assert.equal((await connect(urls[1], { token: second })).me.id, id);
    assert.equal((await connect(urls[0], { token })).me.id, id);
    // Nothing secret is told or kept.
    const told = JSON.stringify([a.got, b.got, await real.board()]);
    assert.ok(!told.includes(PIN) && !told.includes((await real.pinOf("asha rao")).pin));
    const kept = await raw();
    for (const secret of [PIN, token, second]) assert.ok(!kept.includes(secret));
  });

  test(`${kind}: a wrong PIN, no PIN or an unknown name lets nobody in, and all sound the same`, async () => {
    const { url } = await serve({ scoresOnly });
    await owner(url, "Asha");
    await owner(url, "Ravi", null);
    const b = await connect(url);
    const answers = [];
    for (const [name, pin] of [["Asha", "482916"], ["Ravi", PIN], ["Ravi", "000000"], ["Nobody", PIN]]) answers.push(await b.ask({ t: "signin", name, pin }));
    assert.deepEqual(new Set(answers.map((x) => x.problem)), new Set(["That name and PIN don't go together."]));
    assert.ok(answers.every((x) => !x.me && !x.token));
    for (const bad of [{}, { name: "Asha" }, { name: "Asha", pin: null }, { name: "Asha", pin: 482915 }, { name: ["Asha"], pin: PIN }, { name: "Asha", pin: ["482915"] }, { name: "Asha", pin: "48291*" }]) {
      assert.ok((await b.ask({ t: "signin", ...bad })).problem);
    }
    assert.equal((await b.ask({ t: "join", name: "Asha" }, "refused")).t, "refused");
  });
}

test("ten wrong PINs shut the door for a day, on every server and all at once", async () => {
  const { urls, skip } = await serve({ servers: 2 });
  const { a } = await owner(urls[0]);
  const thieves = await Promise.all([...urls, ...urls].map((url) => connect(url)));
  await Promise.all(thieves.flatMap((t, i) => Array.from({ length: 5 }, (_, n) => t.say({ t: "signin", name: "Asha", pin: `9${i}72${n}4` }))));
  for (const t of thieves) while (t.got.filter((m) => m.t === "signin").length < 5) await new Promise((done) => setTimeout(done, 20));
  const said = thieves.flatMap((t) => t.got.filter((m) => m.t === "signin").map((m) => m.problem));
  assert.equal(said.filter((p) => p.includes("don't go together")).length, 10);
  assert.equal(said.filter((p) => p.includes("Too many wrong")).length, 10);
  // Not even the right one now, but whoever is in stays in.
  const b = await connect(urls[1]);
  assert.match((await b.ask({ t: "signin", name: "Asha", pin: PIN })).problem, /Too many wrong/);
  assert.equal((await a.ask({ t: "join", name: "Asha K" }, "joined")).me.name, "Asha K");
  if (process.env.REDIS_URL) return; // its clock can't be moved
  skip(25 * 60 * 60 * 1000);
  assert.equal((await b.ask({ t: "signin", name: "Asha K", pin: PIN })).me.name, "Asha K");
});

test("one address can't go through many names", async () => {
  const { url } = await serve({ limits: { signins: 3 } });
  const b = await connect(url);
  const said = [];
  for (let i = 0; i < 5; i++) said.push((await b.ask({ t: "signin", name: `Player ${i}`, pin: PIN })).problem);
  assert.equal(said.filter((p) => p.includes("Too many tries from here")).length, 2);
});

test("a new PIN signs out the other devices, and the old PIN is worth nothing", async () => {
  const { urls } = await serve({ servers: 2 });
  const { a, id, token } = await owner(urls[0]);
  const near = await connect(urls[0]);
  const far = await connect(urls[1]);
  const [one, two] = [await near.ask({ t: "signin", name: "Asha", pin: PIN }), await far.ask({ t: "signin", name: "Asha", pin: PIN })];
  assert.equal((await a.ask({ t: "pin", pin: "730194" })).me.pin, true);
  for (let i = 0; i < 100 && near.code === null; i++) await new Promise((done) => setTimeout(done, 10));
  assert.equal(near.code, 4003);
  // The other server has seen this token before, and must not believe it any more.
  assert.equal((await connect(urls[0], { token: one.token })).me, null);
  assert.equal((await connect(urls[1], { token: two.token })).me, null);
  assert.equal((await connect(urls[1], { token })).me.id, id);
  const again = await connect(urls[1]);
  assert.ok((await again.ask({ t: "signin", name: "Asha", pin: PIN })).problem);
  assert.equal((await again.ask({ t: "signin", name: "Asha", pin: "730194" })).me.id, id);
  // A signed-out device that is still connected can't change the PIN.
  assert.ok((await far.ask({ t: "pin", pin: "615283" })).problem);
});

test("signing out leaves the player in place, and only works for somebody with a PIN", async () => {
  const { url, real } = await serve();
  const plain = await owner(url, "Ravi", null);
  plain.a.say({ t: "signout" });
  assert.equal((await plain.a.ask({ t: "join", name: "Ravi" }, "joined")).me.id, plain.id);
  const { a, id, token } = await owner(url);
  await a.ask({ t: "signout" }, "forgotten");
  assert.equal((await connect(url, { token })).me, null);
  assert.equal((await real.about(id)).name, "Asha");
  const { me } = await a.ask({ t: "join", name: "Meera" }, "joined");
  assert.notEqual(me.id, id);
  assert.equal((await a.ask({ t: "signin", name: "Asha", pin: PIN })).me.id, id);
});

test("nobody without a player can set a PIN, and nobody can set one for somebody else", async () => {
  const { url, real } = await serve();
  const { id } = await owner(url, "Asha", null);
  const b = await connect(url);
  b.say({ t: "pin", pin: PIN, id, name: "Asha" });
  await b.ask({ t: "beat" });
  assert.equal(await real.pinOf("asha"), null);
  await b.ask({ t: "join", name: "Ravi" }, "joined");
  await b.ask({ t: "pin", pin: PIN, id, name: "Asha" });
  assert.equal(await real.pinOf("asha"), null);
  assert.notEqual((await real.pinOf("ravi")).id, id);
});

test("whoever is forgotten is gone from every device", async () => {
  const { urls, raw, real } = await serve({ servers: 2 });
  const { a, id } = await owner(urls[0]);
  const b = await connect(urls[1]);
  const { token } = await b.ask({ t: "signin", name: "Asha", pin: PIN });
  await a.ask({ t: "forget" }, "forgotten");
  assert.equal((await connect(urls[1], { token })).me, null);
  assert.equal(await real.pinOf("asha"), null);
  assert.ok(!(await raw()).includes(`:tokens:${id}`));
  assert.ok((await b.ask({ t: "signin", name: "Asha", pin: PIN })).problem);
});

test("a life star used on one device is gone on the other", async () => {
  const { urls, real } = await serve({ servers: 2 });
  const { id, token } = await owner(urls[0]);
  await real.addStars(id, 1);
  const b = await connect(urls[1]);
  assert.equal((await b.ask({ t: "signin", name: "Asha", pin: PIN })).me.stars, 1);
  await real.addStars(id, -1);
  assert.equal((await connect(urls[0], { token })).me.stars, 0);
});

test("a best score below the top ten is kept for somebody with a PIN, and only for them", async () => {
  const { real } = await serve();
  const store = createSparingStore(real);
  for (let i = 0; i < 10; i++) {
    await real.register({ id: `r${i}`, token: `r${i}`, name: `Rival ${i}`, nameId: `rival ${i}` });
    await real.record(`r${i}`, { score: 50 + i, planets: 9 });
  }
  const fly = async (id, trip, score) => {
    await store.openTrip({ id: trip, seed: 1, at: Date.now() });
    await store.begin(trip, id, { wide: true, start: -1 });
    return store.finish(trip, id, { score, planets: 7 });
  };
  for (const id of ["p", "q"]) await store.register({ id, token: id, name: `Name ${id}`, nameId: `name ${id}` });
  await fly("p", "one", 12);
  await fly("q", "two", 12);
  assert.equal((await real.about("p")).best, 0);
  await store.setPin("p", "salt.hash", "p"); // what this server has seen is kept from here on
  assert.equal((await real.about("p")).best, 12);
  await fly("p", "three", 20);
  await fly("q", "four", 20);
  assert.deepEqual([(await real.about("p")).best, (await real.about("q")).best], [20, 0]);
  const boards = await real.changes();
  await fly("p", "five", 21);
  assert.equal(await real.changes(), boards); // the board is the same, so nobody has to read it again
});

test("only so many devices, and the oldest goes first", async () => {
  const { real } = await serve();
  await real.register({ id: "p", token: "t0", name: "Asha", nameId: "asha" });
  await real.setPin("p", "salt.hash", "t0");
  assert.equal(await real.signIn("p", "other", "x"), null);
  for (let i = 1; i <= 14; i++) {
    await real.signIn("p", "salt.hash", `t${i}`);
    await new Promise((done) => setTimeout(done, 2));
  }
  assert.equal(await real.find("t1"), null);
  assert.equal((await real.find("t14")).id, "p");
});
