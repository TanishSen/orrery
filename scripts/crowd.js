// Fills the sky with players made of code, to see how the live server copes. They
// connect over real WebSockets and really fly their games, in real time.
//
//   npm run crowd -- 100 40                   100 players for 40 seconds
//   REDIS_URL=... npm run crowd -- 100 40     spread over two servers

import WebSocket from "ws";
import { startServer } from "../server/index.js";
import { createPilot } from "../server/pilot.js";

const [players = 50, seconds = 30] = process.argv.slice(2).map(Number);
const { REDIS_URL } = process.env;
const limits = { visits: 1e6, joins: 1e6 };
const space = `crowd-${Date.now()}`;

async function serve() {
  if (!REDIS_URL) return startServer({ port: 0, limits });
  const [{ Redis }, { createRedisStore }] = await Promise.all([import("ioredis"), import("../server/redis.js")]);
  const redis = new Redis(REDIS_URL);
  return startServer({ port: 0, limits, store: createRedisStore({ redis, space }) });
}
const servers = REDIS_URL ? [await serve(), await serve()] : [await serve()];

const seen = { over: 0, void: 0, stale: 0, closed: 0, live: 0, bytes: 0 };
const told = new Map(); // "player run" -> when they said so
const delays = [];
let last;
const sockets = Array.from({ length: players }, (_, i) => {
  const socket = new WebSocket(`ws://127.0.0.1:${servers[i % servers.length].port}/live`);
  let id;
  const pilot = createPilot(socket, {
    name: `Pilot ${i}`,
    pause: 1500,
    onMessage(message) {
      if (message.t in seen) seen[message.t]++;
      if (message.t === "joined") id = message.me.id;
      if (message.t === "live") last = message;
    },
  });
  // When a trip gets further, how long until somebody on the other server knows?
  const send = socket.send.bind(socket);
  socket.send = (text) => {
    if (id && text.includes('"fly"')) told.set(id, performance.now());
    send(text);
  };
  socket.on("message", (data) => (seen.bytes += data.length));
  socket.on("open", () => pilot.hello());
  socket.on("close", () => seen.closed++);
  return { socket, pilot };
});

const runs = new Map();
const watcher = new WebSocket(`ws://127.0.0.1:${servers.at(-1).port}/live`);
watcher.on("open", () => watcher.send('{"t":"hello"}'));
watcher.on("message", (data) => {
  const { t, top } = JSON.parse(data);
  for (const { id, run } of t === "live" ? top : []) {
    if (run > (runs.get(id) ?? 0) && told.has(id)) delays.push(performance.now() - told.get(id));
    runs.set(id, run);
  }
});

const cpu = process.cpuUsage();
await new Promise((done) => setTimeout(done, seconds * 1000));
const { user, system } = process.cpuUsage(cpu);
const closed = seen.closed;
const board = await servers[0].store.board();
const everybody = await servers[0].store.update();
for (const { socket, pilot } of sockets) {
  pilot.stop();
  socket.close();
}
watcher.close();
delays.sort((a, b) => a - b);
const at = (share) => `${Math.round(delays[Math.floor(delays.length * share)] ?? 0)} ms`;
console.log(`${players} players on ${servers.length} server${servers.length > 1 ? "s and Redis" : ""} for ${seconds} s`);
console.log(`here ${everybody.here}, playing ${everybody.playing}, on today's board ${everybody.players}`);
console.log(`trips finished ${seen.over}, turned away ${seen.void}, lines dropped ${closed}, stale ${seen.stale}`);
console.log(`a new score reaches somebody else in ${at(0.5)} (middle), ${at(0.95)} (slowest twentieth), from ${delays.length}`);
console.log(`each player hears ${(seen.live / players / seconds).toFixed(1)} updates and ${(seen.bytes / players / seconds / 1024).toFixed(2)} KB a second`);
console.log(`processor ${Math.round(((user + system) / 1e4) / seconds)}% of one core, with the players themselves`);
const inOrder = board.every((p, i) => !i || board[i - 1].score >= p.score);
console.log(`today's top five: ${last.top.map((p) => `${p.name} ${p.score}`).join(", ")}; all-time board in order: ${inOrder}`);
await Promise.all(servers.map((s) => s.close()));
process.exit(seen.void || seen.stale || closed || !inOrder ? 1 : 0);
