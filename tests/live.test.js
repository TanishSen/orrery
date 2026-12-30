// The live server, spoken to over real WebSockets. With REDIS_URL set, the players
// are also spread over two servers that only share a database.
import assert from "node:assert/strict";
import { connect as dial } from "node:net";
import { after, describe, test } from "node:test";
import WebSocket from "ws";
import { startServer } from "../server/index.js";
import { createRedisStore } from "../server/redis.js";
import { fly } from "./fly.js";

const pause = (ms) => new Promise((done) => setTimeout(done, ms));
// Putting the clock forward would look like a long silence, so that is allowed.
const quick = { flush: 20, refresh: 100, silence: 1e12 };
const { REDIS_URL } = process.env;

// A clock that can be put forward, so a minute's flight doesn't take a minute.
function makeClock() {
  let ahead = 0;
  return { now: () => Date.now() + ahead, skip: (ms) => (ahead += ms) };
}

const open = [];
after(async () => {
  for (const close of open.reverse()) await close();
});

async function serve(options = {}) {
  const clock = makeClock();
  const server = await startServer({ port: 0, now: clock.now, times: quick, log: () => {}, limits: { visits: 1000, joins: 1000 }, ...options });
  open.push(() => server.close());
  return { ...server, clock, url: `ws://127.0.0.1:${server.port}/live` };
}

let count = 0;
const newName = (word = "Player") => `${word} ${++count}`;

async function connect(url, { token, game, headers } = {}) {
  const socket = new WebSocket(url, { headers });
  const got = [];
  const waiting = new Set();
  let closed = null;
  socket.on("message", (data) => {
    got.push(JSON.parse(data));
    for (const look of waiting) look();
  });
  socket.on("close", (code) => {
    closed = code;
    for (const look of waiting) look();
  });
  socket.on("error", () => {});
  const say = (message) => socket.send(typeof message === "string" ? message : JSON.stringify(message));

  // Waits for the first message from now on, or since `from`, that will do.
  const until = (want, from = 0) =>
    new Promise((done, failed) => {
      const timer = setTimeout(() => failed(new Error(`nothing like ${want} in ${JSON.stringify(got.slice(-3))}`)), 4000);
      const look = () => {
        const found = got.slice(from).find(typeof want === "string" ? (m) => m.t === want : want);
        if (!found) return;
        clearTimeout(timer);
        waiting.delete(look);
        done(found);
      };
      waiting.add(look);
      look();
    });
  await new Promise((done, failed) => socket.once("open", done).once("error", failed));
  say({ t: "hello", token, game });
  const welcome = await until("welcome");
  // Waits until the server has dealt with everything said so far.
  const heard = () => {
    const from = got.length;
    say({ t: "beat", doing: "play", still: 0 });
    return until("beat", from);
  };
  return {
    socket, say, until, got, welcome, heard,
    get closed() {
      return closed;
    },
    top: () => got.findLast((m) => m.live || m.t === "live")?.live?.top ?? got.findLast((m) => m.t === "live")?.top,
    // Shows everybody's view once it looks right.
    sees: (look) => until((m) => m.t === "live" && look(m)),
    async join(name) {
      const from = got.length;
      say({ t: "join", name });
      return until((m) => m.t === "joined" || m.t === "refused", from);
    },
    // Flies a whole game, and moves the clock on by as long as it took.
    async play(clock, game, { goal = 6, start = -1, upTo = Infinity } = {}) {
      const { run, news, steps } = fly({ seed: game.seed, goal, start });
      if (start > 0) clock.skip((start / 120) * 1000);
      say({ t: "start", game: game.id, wide: run.wide, start });
      await heard(); // the time a trip may take is counted from here
      clock.skip((steps / 120) * 1000);
      let from = 0;
      for (const { releases, step } of news.slice(0, upTo)) {
        say({ t: "fly", game: game.id, from, releases: run.releases.slice(from, releases), step });
        from = releases;
      }
      return { run, news, steps, score: news.at(-1).score };
    },
  };
}

const rows = (view) => view.top.map((p) => [p.name, p.score]);

test("nobody plays without a name", async () => {
  const { url, clock } = await serve();
  const a = await connect(url);
  assert.equal(a.welcome.me, null);
  assert.equal(a.welcome.live.here, 0);
  await a.play(clock, a.welcome.game);
  await pause(80);
  assert.equal(a.got.some((m) => m.t === "over"), false);
  for (const name of ["", " ", "x", "<b>hi</b>", "x".repeat(17), "sh1thead", null, 7, { a: 1 }]) {
    assert.equal((await a.join(name)).t, "refused", String(name));
  }
  const { me, token } = await a.join("  Asha   Rao ");
  assert.equal(me.name, "Asha Rao");
  assert.match(token, /^[\w-]{43}$/);
  assert.notEqual(me.id, me.name);
});

test("everybody sees who joins, who plays and what they score, as it happens", async () => {
  const { url, clock } = await serve();
  const [a, b, watcher] = await Promise.all([connect(url), connect(url), connect(url)]);
  await a.join("Asha");
  await b.join("Ravi");
  const joined = await watcher.sees((m) => m.top.length === 2);
  assert.deepEqual(rows(joined).map(([, score]) => score), [0, 0]);
  assert.deepEqual([joined.here, joined.playing], [2, 0]);
  assert.ok(watcher.got.some((m) => m.news?.some((n) => n.kind === "join" && n.name === "Asha")));

  const flight = await a.play(clock, a.welcome.game, { goal: 7, upTo: 6 });
  const { score } = flight.news[5];
  const during = await watcher.sees((m) => m.top[0]?.name === "Asha" && m.top[0]?.score === score);
  assert.deepEqual([during.top[0].state, during.top[0].run, during.playing], ["playing", score, 1]);

  const other = await b.play(clock, b.welcome.game, { goal: 12 });
  const { me, score: final } = await b.until("over");
  assert.equal(final, other.score);
  assert.deepEqual([me.best, me.today, me.rankToday, me.rank, me.trips], [final, final, 1, 1, 1]);
  const end = await watcher.sees((m) => m.top[0]?.name === "Ravi" && m.top[0]?.state === "finished");
  assert.deepEqual(rows(end), [["Ravi", final], ["Asha", score]]);
  assert.deepEqual((await watcher.until((m) => m.t === "board" && m.players.length)).players.map((p) => [p.name, p.score]), [["Ravi", final]]);
});

test("the comet can be taken over from the demo", async () => {
  const { url, clock } = await serve();
  const a = await connect(url);
  await a.join("Asha");
  const { score } = await a.play(clock, a.welcome.game, { start: 900, goal: 5 });
  assert.equal((await a.until("over")).score, score);
});

test("only the best five are shown, and the others are told where they stand", async () => {
  const { url, clock } = await serve({ limits: { visits: 1000, burst: 1000 } });
  const all = await Promise.all(Array.from({ length: 8 }, () => connect(url)));
  for (const [i, p] of all.entries()) {
    await p.join(`Player ${i}`);
    await p.play(clock, p.welcome.game, { goal: 3 + i * 3 });
    await p.until("over");
  }
  const last = await all[0].sees((m) => m.players === 8 && m.top.length === 5 && m.top[0]?.name === "Player 7" && m.top[0]?.score >= 24);
  assert.deepEqual(rows(last).map(([name]) => name), ["Player 7", "Player 6", "Player 5", "Player 4", "Player 3"]);
  assert.equal((await all[0].until((m) => m.t === "rank" && m.rank === 8)).rank, 8);
});

test("a name that is taken is refused, with another that is free", async () => {
  const { url } = await serve();
  const [a, b, c] = await Promise.all([connect(url), connect(url), connect(url)]);
  await a.join("Asha");
  const first = await b.join("ASHA");
  assert.deepEqual([first.t, first.other], ["refused", "ASHA 2"]);
  assert.equal((await b.join(first.other)).t, "joined");
  assert.equal((await c.join("asha")).other, "asha 3");
  // Taking a new name doesn't make a second player.
  const again = await b.join("Meera");
  assert.equal(again.token, undefined);
  const seen = await a.sees((m) => m.top.some((p) => p.name === "Meera"));
  assert.deepEqual([seen.players, seen.here], [2, 2]);
});

test("a page that is loaded again is the same player", async () => {
  const { url, clock } = await serve();
  const a = await connect(url);
  const { token, me } = await a.join("Asha");
  const { score } = await a.play(clock, a.welcome.game);
  await a.until("over");
  for (let i = 0; i < 3; i++) {
    a.socket.close();
    const back = await connect(url, { token });
    assert.deepEqual([back.welcome.me.id, back.welcome.me.best], [me.id, score]);
    assert.deepEqual([back.welcome.live.players, back.welcome.live.here, back.welcome.live.top[0].score], [1, 1, score]);
    back.socket.close();
  }
  assert.equal((await connect(url, { token: "somebody else" })).welcome.me, null);
});

test("someone who leaves is marked at once, and gone when their time is up", async () => {
  const { url } = await serve({ times: { ...quick, grace: 300 } });
  const [a, b] = await Promise.all([connect(url), connect(url)]);
  await a.join("Asha");
  await b.join("Ravi");
  await b.sees((m) => m.here === 2);
  a.socket.terminate();
  const away = await b.sees((m) => m.here === 1);
  assert.equal(away.top.find((p) => p.name === "Asha").state, "disconnected");
  const gone = await b.sees((m) => m.top.length === 1);
  assert.deepEqual(rows(gone), [["Ravi", 0]]);
});

test("a connection that says nothing is closed, and an open tab isn't a player", async () => {
  const { url } = await serve({ times: { ...quick, silence: 400, idle: 150, flying: 150 } });
  const [quiet, idle, watcher] = await Promise.all([connect(url), connect(url), connect(url)]);
  await quiet.join("Quiet");
  await idle.join("Idle");
  idle.say({ t: "start", game: idle.welcome.game.id, wide: true, start: -1 });
  await watcher.sees((m) => m.playing === 1);
  const beat = setInterval(() => [idle, watcher].forEach((p) => p.say({ t: "beat", doing: "play", still: 5000 })), 80);
  const later = await watcher.sees((m) => m.playing === 0 && m.top.some((p) => p.name === "Idle" && p.state === "idle"));
  assert.equal(later.playing, 0);
  await watcher.sees((m) => m.top.some((p) => p.name === "Quiet" && p.state === "disconnected"));
  assert.notEqual(quiet.closed, null);
  assert.equal(idle.closed, null);
  clearInterval(beat);
});

test("a trip goes on after the connection drops", async () => {
  const { url, clock } = await serve();
  const a = await connect(url);
  const { token } = await a.join("Asha");
  const { id } = a.welcome.game;
  const { run, news, steps, score } = await a.play(clock, a.welcome.game, { goal: 9, upTo: 7 });
  await a.sees((m) => m.top[0]?.run === news[6].score);
  a.socket.terminate();

  const b = await connect(url, { token, game: id });
  assert.equal(b.welcome.game.id, id);
  b.say({ t: "start", game: id, wide: false, start: 40 }); // it can't be begun differently now
  b.say({ t: "fly", game: id, from: 0, releases: run.releases, step: steps });
  assert.equal((await b.until("over")).score, score);
  // And it can't be sent again.
  const c = await connect(url, { token, game: id });
  assert.notEqual(c.welcome.game.id, id);
  assert.equal(c.welcome.me.trips, 1);
});

test("a trip that wasn't flown is turned away", async () => {
  const { url, clock, live } = await serve();
  const cheat = async (tell) => {
    const a = await connect(url);
    await a.join(newName("Cheat"));
    const { id, seed } = a.welcome.game;
    const { run, steps } = fly({ seed, goal: 6 });
    a.say({ t: "start", game: id, wide: true, start: -1 });
    await a.heard();
    tell({ ...a, id, run, steps, fly: (more) => a.say({ t: "fly", game: id, from: 0, releases: run.releases, step: steps, ...more }) });
    return a;
  };
  const reasons = {
    "longer than an hour": ({ fly }) => fly({ step: 60 * 60 * 120 + 1 }),
    "a release in mid-flight": ({ fly, run, steps }) => (clock.skip(1e5), fly({ releases: [...run.releases, run.releases.at(-1) + 1].slice(0, 99), step: steps })),
    "out of order": ({ fly, run }) => (clock.skip(1e5), fly({ releases: run.releases.toReversed() })),
    "after the step it has got to": ({ fly, run }) => (clock.skip(1e5), fly({ releases: run.releases, step: run.releases[0] })),
    "changed afterwards": ({ fly, run }) => {
      clock.skip(1e5);
      fly({ releases: run.releases.slice(0, 2), step: run.releases[1] });
      fly({ releases: [run.releases[0], run.releases[1] - 1, run.releases[2]], step: run.releases[2] });
    },
  };
  for (const [what, tell] of Object.entries(reasons)) {
    const a = await cheat(tell);
    const { next } = await a.until("void");
    assert.ok(next.id, what);
    assert.equal(a.got.some((m) => m.t === "over"), false, what);
  }

  // A score in the message changes nothing.
  const liar = await cheat(({ say, id }) => say({ t: "fly", game: id, from: 0, releases: [], step: 1, score: 9999 }));
  await pause(80);
  const seen = liar.got.findLast((m) => m.t === "live");
  assert.ok(seen.top.every((p) => p.score < 10), JSON.stringify(seen.top));

  // A trip begun from further on than the demo can have got.
  const ahead = await connect(url);
  await ahead.join(newName("Cheat"));
  ahead.say({ t: "start", game: ahead.welcome.game.id, wide: true, start: 90_000 });
  await ahead.until("void");

  // Somebody else's game can't be used.
  const [mine, theirs] = await Promise.all([connect(url), connect(url)]);
  await mine.join(newName());
  await theirs.join(newName());
  await theirs.play(clock, mine.welcome.game);
  await pause(80);
  assert.equal(theirs.got.some((m) => m.t === "over"), false);
  assert.ok(live.size > 0);
});

test("a trip is checked no faster than it can have been flown", async () => {
  const { url, clock } = await serve();
  const a = await connect(url);
  await a.join("Asha");
  const { id, seed } = a.welcome.game;
  const { run, steps, news } = fly({ seed, goal: 6 });
  clock.skip(1e6); // waiting before the start is no help
  a.say({ t: "start", game: id, wide: true, start: -1 });
  const all = { t: "fly", game: id, from: 0, releases: run.releases, step: steps };
  a.say(all);
  const { ms } = await a.until("wait");
  await a.heard();
  assert.equal(a.got.some((m) => m.t === "over" || m.top?.some((p) => p.score)), false);
  // Somebody whose connection was lost as they began only has to wait.
  clock.skip(ms);
  a.say(all);
  assert.equal((await a.until("over")).score, news.at(-1).score);
});

test("a new connection can't change what was already flown", async () => {
  const { url, clock } = await serve();
  const a = await connect(url);
  const { token } = await a.join("Asha");
  const { id } = a.welcome.game;
  const { run, news, steps } = await a.play(clock, a.welcome.game, { goal: 9, upTo: 7 });
  await a.heard();
  const known = news[6].releases;
  assert.ok(known > 1);

  // With the first connection still open, and then with it gone.
  for (const leave of [() => {}, () => a.socket.terminate()]) {
    leave();
    await pause(60);
    const b = await connect(url, { token, game: id });
    assert.equal(b.welcome.game.id, id);
    b.say({ t: "start", game: id, wide: true, start: -1 });
    b.say({ t: "fly", game: id, from: 0, releases: run.releases.slice(0, known), step: news[6].step }); // the truth is fine
    await b.heard();
    assert.equal(b.got.some((m) => m.t === "void"), false);
    b.socket.terminate();
  }
  await pause(60);
  const cheat = await connect(url, { token, game: id });
  cheat.say({ t: "start", game: id, wide: true, start: -1 });
  cheat.say({ t: "fly", game: id, from: 0, releases: [run.releases[0], run.releases[1] - 1, ...run.releases.slice(2)], step: steps });
  await cheat.until("void");
  assert.equal(cheat.got.some((m) => m.t === "over"), false);
});

test("a trip that ended as the line dropped is still said to count", async () => {
  const { url, clock } = await serve();
  const a = await connect(url);
  const { token } = await a.join("Asha");
  const { id } = a.welcome.game;
  const { score } = await a.play(clock, a.welcome.game);
  await a.until("over");
  a.socket.terminate();
  const { welcome } = await connect(url, { token, game: id });
  assert.deepEqual(welcome.over, { game: id, score });
  assert.notEqual(welcome.game.id, id);
  assert.equal((await connect(url, { game: id })).welcome.over, undefined); // nobody else is told
});

test("a long trip doesn't keep the others waiting", async () => {
  const { url, clock } = await serve();
  const [a, b] = await Promise.all([connect(url), connect(url)]);
  await a.join("Asha");
  a.say({ t: "start", game: a.welcome.game.id, wide: true, start: -1 });
  await a.heard();
  clock.skip(3.6e6);
  a.say({ t: "fly", game: a.welcome.game.id, from: 0, releases: [], step: 430_000 }); // round the first planet for an hour
  let flown = false;
  const done = a.heard().then(() => (flown = true));
  let turns = 0;
  while (!flown) {
    await b.heard();
    turns++;
    await pause(10);
  }
  await done;
  assert.ok(turns > 3, `the others had ${turns} turns`);
});

test("nonsense and floods are cut off, and the server carries on", async () => {
  const { url } = await serve();
  for (const bad of ["{", "null", "[]", '{"t":"constructor"}', '{"t":7}']) {
    const a = await connect(url);
    for (let i = 0; i < 6; i++) a.say(bad);
    await pause(60);
    assert.equal(a.closed, 1008, bad);
  }
  const flood = await connect(url);
  for (let i = 0; i < 100; i++) flood.say({ t: "beat", doing: "title", still: 0 });
  await pause(100);
  assert.equal(flood.closed, 1008);
  const big = await connect(url);
  big.say({ t: "join", name: "x".repeat(70_000) });
  await pause(60);
  assert.equal(big.closed, 1009);
  assert.equal((await (await connect(url)).join("Asha")).t, "joined");
});

test("an address that makes no sense doesn't stop the server", async () => {
  const { url, port } = await serve();
  for (const upgrade of ["", "connection: upgrade\r\nupgrade: websocket\r\n"]) {
    for (const path of ["//", "//[", "http://[", "/%"]) {
      const socket = dial(port, "127.0.0.1");
      socket.on("error", () => {});
      socket.write(`GET ${path} HTTP/1.1\r\nhost: x\r\n${upgrade}\r\n`);
      socket[upgrade ? "destroySoon" : "end"]();
      await new Promise((done) => socket.once("close", done).resume());
    }
  }
  assert.equal((await (await connect(url)).join("Asha")).t, "joined");
});

test("behind a proxy, only the address the proxy saw is counted", async () => {
  const { url } = await serve({ trustProxy: true, limits: { visits: 1000, joins: 1 } });
  const from = (made, real) => connect(url, { headers: { "x-forwarded-for": `${made}, ${real}` } });
  assert.equal((await (await from("1.1.1.1", "9.9.9.9")).join("Asha")).t, "joined");
  assert.equal((await (await from("2.2.2.2", "9.9.9.9")).join("Ravi")).t, "refused");
  assert.equal((await (await from("1.1.1.1", "8.8.8.8")).join("Ravi")).t, "joined");
});

test("other sites can't connect, and too many visits have to wait", async () => {
  const { url } = await serve({ limits: { visits: 3, joins: 1 } });
  await assert.rejects(connect(url, { headers: { origin: "https://elsewhere.example" } }), /403/);
  await assert.rejects(connect(url, { headers: { origin: "null" } }), /403/);
  const [a, b] = [await connect(url, { headers: { origin: url.replace("ws:", "http:").replace("/live", "") } }), await connect(url)];
  assert.equal((await a.join("Asha")).t, "joined");
  assert.match((await b.join("Ravi")).problem, /Too many new players/);
  await connect(url);
  const last = new WebSocket(url);
  assert.equal(await new Promise((done) => last.once("close", done)), 1013);
});

test("a trip that was open for hours isn't said to count", async () => {
  const { url, clock } = await serve();
  const a = await connect(url);
  await a.join("Asha");
  const { run, steps } = fly({ seed: a.welcome.game.seed, goal: 6 });
  a.say({ t: "start", game: a.welcome.game.id, wide: true, start: -1 });
  await a.heard();
  clock.skip(3 * 60 * 60 * 1000);
  await a.until("live");
  await pause(150); // the store clears away what is too old
  a.say({ t: "fly", game: a.welcome.game.id, from: 0, releases: run.releases, step: steps });
  assert.match((await a.until("void")).reason, /open for too long/);
  await pause(150);
  assert.equal(a.got.some((m) => m.t === "live" && m.top.some((p) => p.score)), false); // and earns no place
});

test("a trip has two hours from when it begins, not from when its seed was given", async () => {
  const { url, clock } = await serve();
  const a = await connect(url);
  await a.join("Asha");
  clock.skip(119 * 60 * 1000); // the title was open all this time
  await a.heard();
  const { run, steps, news } = fly({ seed: a.welcome.game.seed, goal: 6 });
  a.say({ t: "start", game: a.welcome.game.id, wide: true, start: -1 });
  await a.heard();
  clock.skip(5 * 60 * 1000);
  await pause(150);
  a.say({ t: "fly", game: a.welcome.game.id, from: 0, releases: run.releases, step: steps });
  assert.equal((await a.until("over")).score, news.at(-1).score);
});

test("a trip that ends elsewhere while the player comes back still counts", async () => {
  const { url, clock, store } = await serve();
  const a = await connect(url);
  const { token, me } = await a.join("Asha");
  const { id } = a.welcome.game;
  await a.play(clock, a.welcome.game, { goal: 9, upTo: 4 });
  await a.heard();
  const b = await connect(url, { token, game: id });
  assert.equal(b.welcome.game.id, id);
  // Between that welcome and what comes now, another server ends the trip.
  await store.finish(id, me.id, { score: 12, planets: 9, catches: 8, grazes: 0, leaps: 0 });
  b.say({ t: "start", game: id, wide: true, start: -1 });
  const over = await b.until("over");
  assert.deepEqual([over.game, over.score, over.me.best, over.me.trips], [id, 12, 12, 1]);
  assert.equal(b.got.some((m) => m.t === "void"), false);
  assert.notEqual(over.next.id, id);
});

test("a trip given up elsewhere isn't said to count", async () => {
  const { url, clock, store } = await serve();
  const a = await connect(url);
  await a.join("Asha");
  const { run, steps } = fly({ seed: a.welcome.game.seed, goal: 6 });
  a.say({ t: "start", game: a.welcome.game.id, wide: true, start: -1 });
  await a.heard();
  clock.skip((steps / 120) * 1000);
  await store.drop(a.welcome.game.id);
  a.say({ t: "fly", game: a.welcome.game.id, from: 0, releases: run.releases, step: steps });
  await a.until("void");
  await pause(150);
  assert.equal(a.got.some((m) => m.t === "over"), false);
  assert.equal(a.got.some((m) => m.t === "live" && m.top.some((p) => p.score)), false); // nor earns a place
});

test("a trip that counted elsewhere is still said to count hours later", async () => {
  const { url, clock, store } = await serve();
  const a = await connect(url);
  const { me } = await a.join("Asha");
  const { id, seed } = a.welcome.game;
  const { run, steps } = fly({ seed, goal: 6 });
  a.say({ t: "start", game: id, wide: true, start: -1 });
  await a.heard();
  await store.finish(id, me.id, { score: 12, planets: 9, catches: 8, grazes: 0, leaps: 0 });
  clock.skip(119.5 * 60 * 1000);
  a.say({ t: "fly", game: id, from: 0, releases: run.releases, step: steps });
  assert.equal((await a.until("over")).score, 12);
  // And the next one can be flown as usual.
  const { next } = await a.until("over");
  const { score } = await a.play(clock, next);
  assert.equal((await a.until((m) => m.t === "over" && m.game === next.id)).score, score);
});

test("everybody hears once that somebody reached 25, however often they do", async () => {
  const { url, clock } = await serve({ limits: { visits: 1000, joins: 1000, burst: 1000 } });
  const [a, watcher] = await Promise.all([connect(url), connect(url)]);
  await a.join("Asha");
  let game = a.welcome.game;
  for (let i = 0; i < 2; i++) {
    const { id } = game;
    await a.play(clock, game, { goal: 27 });
    a.say({ t: "done", game: id }); // a trip this long may have earned a star, which it doesn't use
    game = (await a.until((m) => m.t === "over" && m.game === id)).next;
  }
  await pause(100);
  const marks = watcher.got.flatMap((m) => m.news ?? []).filter((n) => n.kind === "mark" && n.score === 25);
  assert.equal(marks.length, 1);
});

test("somebody whose name was taken away is signed out, even if nobody said so", async () => {
  const { url, store } = await serve();
  const [a, watcher] = await Promise.all([connect(url), connect(url)]);
  await a.join("Asha");
  await watcher.join("Ravi");
  store.publish = async () => {}; // the news is lost
  await store.remove("asha");
  await pause(300);
  assert.equal(a.closed, 4001);
  assert.equal(watcher.closed, null);
});

test("a player can be forgotten", async () => {
  const { url, clock } = await serve();
  const [a, watcher] = await Promise.all([connect(url), connect(url)]);
  const { token } = await a.join("Asha");
  await a.play(clock, a.welcome.game);
  await a.until("over");
  await watcher.sees((m) => m.top.length === 1);
  a.say({ t: "forget" });
  await a.until("forgotten");
  const from = watcher.got.length;
  await watcher.until((m) => m.t === "live" && !m.top.length, Math.max(0, from - 2));
  assert.equal((await connect(url, { token })).welcome.me, null);
  assert.deepEqual((await connect(url)).welcome.board, []);
});

test("yesterday's scores don't count today", async () => {
  const { url, clock } = await serve();
  const [a, watcher] = await Promise.all([connect(url), connect(url)]);
  await a.join("Asha");
  const { score } = await a.play(clock, a.welcome.game);
  await a.until("over");
  await watcher.sees((m) => m.top[0]?.score === score);
  const from = watcher.got.length;
  clock.skip(24 * 60 * 60 * 1000);
  const next = await watcher.until((m) => m.t === "live" && m.top[0]?.score !== score && m.top.length === 1, from);
  assert.deepEqual(rows(next), [["Asha", 0]]);
});

test("a score from just before midnight isn't counted the next day", async () => {
  const { url, clock } = await serve({ times: { ...quick, flush: 200, refresh: 1e6 } });
  const day = 24 * 60 * 60 * 1000;
  const left = () => day - (clock.now() % day);
  clock.skip((left() + day - 90_000) % day);
  const a = await connect(url);
  await a.join("Asha");
  const { run, news } = fly({ seed: a.welcome.game.seed, goal: 6 });
  a.say({ t: "start", game: a.welcome.game.id, wide: true, start: -1 });
  await a.heard();
  await pause(250);
  clock.skip(left() - 100); // a tenth of a second to go
  const { releases, step, score } = news.find((n) => n.score === news.at(-1).score);
  assert.ok(score > 0);
  const from = a.got.length;
  a.say({ t: "fly", game: a.welcome.game.id, from: 0, releases: run.releases.slice(0, releases), step });
  const { top } = await a.until((m) => m.t === "live" && m.top[0]?.run === score, from);
  assert.deepEqual(top.map((p) => p.score), [0]);
});

test("coming back after midnight doesn't bring yesterday's score along", async () => {
  const { url, clock } = await serve();
  const day = 24 * 60 * 60 * 1000;
  const left = () => day - (clock.now() % day);
  clock.skip((left() + day - 10 * 60_000) % day);
  const a = await connect(url);
  const { token } = await a.join("Asha");
  const { id } = a.welcome.game;
  const { news, run } = await a.play(clock, a.welcome.game, { goal: 9, upTo: 7 });
  assert.ok(news[6].score > 0);
  await a.sees((m) => m.top[0]?.score === news[6].score);
  a.socket.terminate();
  await pause(60);
  clock.skip(left() + 1000);
  const b = await connect(url, { token, game: id });
  b.say({ t: "start", game: id, wide: true, start: -1 });
  await b.until((m) => m.t === "live" && m.top[0]?.state === "playing" && m.top[0]?.run === news[6].score);
  assert.equal(b.top()[0].score, 0);
  // What they score from here on is today's.
  b.say({ t: "fly", game: id, from: 0, releases: run.releases, step: news.at(-1).step });
  assert.equal((await b.until("over")).me.today, news.at(-1).score);
});

test("a player below the best five hears when somebody passes them", async () => {
  const { url, clock, store } = await serve();
  const fill = (id, score) => store.update([{ id, conn: id, state: "finished", run: 0, score, lease: 1e9, fresh: true }]);
  for (let i = 0; i < 7; i++) {
    await store.register({ id: `f${i}`, token: `f${i}`, name: `Filler ${i}`, nameId: `filler ${i}` });
    await fill(`f${i}`, i < 5 ? 100 + i : 0);
  }
  const a = await connect(url);
  await a.join("Asha");
  const { score } = await a.play(clock, a.welcome.game);
  await a.until("over");
  await a.until((m) => m.t === "rank" && m.rank === 6);
  await fill("f5", score + 1); // nothing that everybody sees has changed
  assert.equal((await a.until((m) => m.t === "rank" && m.rank === 7)).score, score);
});

test("the demo says that it is one", async () => {
  const { url } = await serve({ demo: true });
  const a = await connect(url);
  assert.equal(a.welcome.demo, true);
  assert.equal((await connect((await serve()).url)).welcome.demo, false);
});

test("when the store can't be reached, nobody is told that things are live", async () => {
  const server = await serve();
  const a = await connect(server.url);
  await a.join("Asha");
  const { update } = server.store;
  server.store.update = async () => {
    throw new Error("no database");
  };
  assert.equal((await a.until("stale")).stale, true);
  const from = a.got.length;
  server.store.update = update;
  assert.equal((await a.until((m) => m.t === "stale" && !m.stale, from)).stale, false);
  // They may have cleared it all meanwhile, so they are told again.
  assert.deepEqual(rows(await a.until("live", from)), [["Asha", 0]]);
  await a.until("board", from);
});

describe("two servers and one database", { skip: !REDIS_URL && "needs REDIS_URL" }, () => {
  const pair = async (options) => {
    const { Redis } = await import("ioredis");
    const space = `test-${process.pid}-${Date.now()}`;
    const make = () => {
      const redis = new Redis(REDIS_URL);
      return serve({ store: createRedisStore({ redis, space }), ...options });
    };
    return Promise.all([make(), make()]);
  };

  test("players on one are seen on the other, and can move between them", async () => {
    const [one, two] = await pair();
    const [a, b] = await Promise.all([connect(one.url), connect(two.url)]);
    const { token } = await a.join("Asha");
    assert.equal((await b.join("asha")).t, "refused");
    await b.join("Ravi");
    for (const p of [a, b]) assert.equal((await p.sees((m) => m.here === 2)).top.length, 2);

    const { id, seed } = a.welcome.game;
    const { run, news, steps } = fly({ seed, goal: 8 });
    a.say({ t: "start", game: id, wide: true, start: -1 });
    await a.heard();
    one.clock.skip(1e5);
    two.clock.skip(1e5);
    a.say({ t: "fly", game: id, from: 0, releases: run.releases.slice(0, news[4].releases), step: news[4].step });
    await b.sees((m) => m.top[0]?.name === "Asha" && m.top[0]?.run === news[4].score);

    // The new connection is open before the old one closes.
    const moved = await connect(two.url, { token, game: id });
    moved.say({ t: "start", game: id, wide: true, start: -1 });
    moved.say({ t: "fly", game: id, from: 0, releases: run.releases, step: steps });
    a.socket.close();
    const { me, score } = await moved.until("over");
    assert.deepEqual([score, me.trips], [news.at(-1).score, 1]);
    const end = await b.sees((m) => m.top[0]?.score === score && m.top[0]?.state === "finished");
    assert.deepEqual([end.here, end.players], [2, 2]);
  });

  test("what was flown on one can't be changed on the other", async () => {
    const [one, two] = await pair();
    const a = await connect(one.url);
    const { token } = await a.join("Asha");
    const { id } = a.welcome.game;
    const { run, steps } = await a.play(one.clock, a.welcome.game, { goal: 9, upTo: 7 });
    two.clock.skip(1e5);
    await a.heard();
    a.socket.close();
    await pause(100);
    const b = await connect(two.url, { token, game: id });
    b.say({ t: "start", game: id, wide: true, start: -1 });
    b.say({ t: "fly", game: id, from: 0, releases: [run.releases[0], run.releases[1] - 1, ...run.releases.slice(2)], step: steps });
    await b.until("void");
  });

  test("a player who is forgotten on one is signed out on the other", async () => {
    const [one, two] = await pair();
    const a = await connect(one.url);
    const { token } = await a.join("Asha");
    const b = await connect(two.url, { token });
    assert.equal(b.welcome.me.name, "Asha");
    a.say({ t: "forget" });
    await a.until("forgotten");
    await pause(100);
    assert.equal(b.closed, 4001);
    assert.equal(a.closed, null);
  });
});
