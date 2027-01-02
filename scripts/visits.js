// Many players at once on a server that wants to be left alone between trips (scores only),
// to see what each of them costs: how long they are connected, and what the database is asked.
// They hang up while they fly, and hand the trip in when it is over, as the game does.
//
//   npm run visits -- 500 45                  500 players for 45 seconds
//   REDIS_URL=... npm run visits -- 500 45    with the players kept in Redis, which counts the commands

import { fork } from "node:child_process";
import { fileURLToPath } from "node:url";
import WebSocket from "ws";
import { fly } from "../tests/fly.js";
import { VERSION } from "../server/versions.js";

const LINGER = 1000; // as in src/live.js
// An answer that never comes ends the whole test, and says so.
const soon = (what, promise) => Promise.race([promise, wait(10_000).then(() => Promise.reject(new Error(`no answer to ${what} in ten seconds`)))]);
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

if (process.send) await serve();
else await visit();

// --- The server, in a process of its own --------------------------------------

async function serve() {
  const { startServer } = await import("../server/index.js");
  const { REDIS_URL } = process.env;
  let real, redis;
  if (REDIS_URL) {
    const [{ Redis }, { createRedisStore }] = await Promise.all([import("ioredis"), import("../server/redis.js")]);
    redis = new Redis(REDIS_URL);
    real = createRedisStore({ redis, space: `visits-${Date.now()}` });
  } else real = (await import("../server/memory.js")).createMemoryStore();
  const asked = {};
  const store = Object.fromEntries(Object.keys(real).map((name) => [name, (...args) => ((asked[name] = (asked[name] ?? 0) + 1), real[name].apply(real, args))]));
  const server = await startServer({ port: 0, store, scoresOnly: true, limits: { visits: 1e9, joins: 1e9 } });
  const commands = async () => {
    if (!redis) return null;
    const stats = await redis.info("commandstats");
    return [...stats.matchAll(/^cmdstat_([\w|]+):calls=(\d+)/gm)].reduce((all, [, name, calls]) => (name === "info" ? all : all + Number(calls)), 0);
  };
  let before, cpu;
  process.on("message", async (what) => {
    if (what === "begin") {
      for (const name of Object.keys(asked)) delete asked[name];
      [before, cpu] = [await commands(), process.cpuUsage()];
      return process.send({ begun: true });
    }
    const { user, system } = process.cpuUsage(cpu);
    const after = await commands();
    const board = await real.board();
    process.send({ asked, commands: after === null ? null : after - before, cpu: (user + system) / 1e6, board, memory: process.memoryUsage().rss / 2 ** 20 });
  });
  process.send({ port: server.port });
}

// --- The players ----------------------------------------------------------------

async function visit() {
  const [players = 100, seconds = 45] = process.argv.slice(2).map(Number);
  const server = fork(fileURLToPath(import.meta.url));
  const answer = () => new Promise((done) => server.once("message", done));
  const { port } = await answer();
  const seen = { over: 0, wrong: 0, turned: 0, lines: 0, dropped: 0 };
  const waits = [];
  let connected = 0; // milliseconds, of all together
  let most = 0;
  let now = 0;

  function connect(hello) {
    return new Promise((done, failed) => {
      const socket = new WebSocket(`ws://127.0.0.1:${port}/live`);
      const heard = new Map();
      let from, leaving;
      const line = {
        say: (message) => socket.send(JSON.stringify(message)),
        until: (...types) => new Promise((hear) => types.forEach((type) => heard.set(type, hear))),
        async hangUp() {
          await wait(LINGER);
          leaving = true;
          socket.close();
        },
      };
      socket.on("open", () => {
        seen.lines++;
        from = performance.now();
        most = Math.max(most, ++now);
        line.say({ t: "hello", v: VERSION, ...hello });
      });
      socket.on("message", (data) => {
        const message = JSON.parse(data);
        if (message.t === "welcome") done([line, message]);
        const hear = heard.get(message.t);
        heard.delete(message.t);
        hear?.(message);
      });
      socket.on("close", () => {
        connected += performance.now() - from;
        now--;
        if (!leaving) seen.dropped++;
      });
      socket.on("error", failed);
    });
  }

  let until = Infinity;
  async function player(i) {
    let [line, { game }] = await connect({});
    const joined = line.until("joined", "refused");
    line.say({ t: "join", name: `Pilot ${i + 1000}` });
    const { token, problem } = await joined;
    if (!token) throw new Error(`Pilot ${i}: ${problem}`);
    void line.hangUp();
    await ready;
    await wait(Math.random() * 20_000);
    while (performance.now() < until) {
      const { run, news, steps } = fly({ seed: game.seed, goal: 3 + Math.floor(Math.random() * 12) });
      await wait((steps / 120) * 1000);
      const over = performance.now();
      let welcome;
      [line, welcome] = await soon("hello", connect({ token, game: game.id }));
      if (welcome.game.id !== game.id) seen.turned++;
      const verdict = line.until("over", "void", "ask");
      line.say({ t: "start", game: game.id, wide: run.wide, start: run.start });
      line.say({ t: "fly", game: game.id, from: 0, releases: run.releases, step: news.at(-1).step, lives: [] });
      let said = await soon(`trip ${game.id}, seed ${game.seed}`, verdict);
      if (said.t === "ask") {
        const end = line.until("over", "void");
        line.say({ t: "done", game: game.id });
        said = await end;
      }
      waits.push(performance.now() - over);
      if (said.t === "over" && said.score === news.at(-1).score) seen.over++;
      else seen.wrong++;
      game = said.next;
      void line.hangUp();
      await wait(1000 + Math.random() * 3000);
    }
  }

  let begin;
  const ready = new Promise((done) => (begin = done));
  const all = Array.from({ length: players }, (_, i) => player(i));
  await wait(LINGER + 1500 + players * 2);
  const counted = answer();
  server.send("begin");
  await counted;
  Object.assign(seen, { lines: 0 });
  connected = most = 0;
  const began = performance.now();
  until = began + seconds * 1000;
  begin();
  await Promise.all(all);
  await wait(LINGER + 300);
  const result = answer();
  server.send("end");
  const { asked, commands, cpu, board, memory } = await result;
  const trips = seen.over + seen.wrong;
  const time = (performance.now() - began) / 1000;
  waits.sort((a, b) => a - b);
  const at = (share) => `${Math.round(waits[Math.min(waits.length - 1, Math.floor(waits.length * share))])} ms`;
  const inOrder = board.every((p, i) => !i || board[i - 1].score >= p.score);
  console.log(`${players} players for ${Math.round(time)} s: ${trips} trips, ${seen.wrong} went wrong, ${seen.turned} tickets turned away, ${seen.dropped} lines dropped`);
  console.log(`the score comes back in ${at(0.5)} (middle), ${at(0.95)} (slowest twentieth), ${at(1)} (slowest)`);
  console.log(`connected for ${(connected / 1000 / trips).toFixed(2)} s a trip on ${(seen.lines / trips).toFixed(2)} lines, ${most} at once at most`);
  console.log(`asked of the store for each trip: ${Object.entries(asked).map(([name, n]) => `${name} ${(n / trips).toFixed(2)}`).join(", ")}`);
  if (commands !== null) console.log(`${(commands / trips).toFixed(1)} database commands a trip`);
  console.log(`the server used ${((cpu / trips) * 1000).toFixed(1)} ms of a processor a trip (${Math.round((cpu / time) * 100)}% of one), and ${Math.round(memory)} MB; the board is in order: ${inOrder}`);
  server.kill();
  process.exit(seen.wrong || seen.turned || seen.dropped || !inOrder ? 1 : 0);
}
