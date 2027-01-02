// Serves the game and its live server from one place.
//
//   npm start                      players and scores are kept in memory
//   REDIS_URL=... npm start        they are kept in Redis
//   SCORES_ONLY=1 npm start        no live play, and very few database commands
//   npm run demo                   with pretend players, and labelled as a demo
//
// PORT, HOST, ORIGINS (other sites whose pages may connect, with commas between)
// and TRUST_PROXY=1 (believe X-Forwarded-For) are optional.

import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer } from "ws";
import { startDemo } from "./demo.js";
import { LARGEST, createLive } from "./live.js";
import { createMemoryStore } from "./memory.js";
import { createSparingStore } from "./sparing.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const SERVED = /^\/(src|css|fonts|assets)\/[\w./-]+$/;
const PAGES = /^\/(privacy|support|delete)$/; // for reading only, each a file of its own
const TYPES = {
  ".avif": "image/avif",
  ".css": "text/css",
  ".html": "text/html; charset=utf-8",
  ".jpg": "image/jpeg",
  ".js": "text/javascript",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
};

const HEADERS = {
  "cache-control": "no-cache",
  "referrer-policy": "strict-origin-when-cross-origin",
  "x-content-type-options": "nosniff",
};

// What was asked for, or nothing if it makes no sense.
const pathOf = ({ url }) => (URL.canParse(url, "http://localhost") ? new URL(url, "http://localhost").pathname : "");

export async function startServer({ port = 4173, host = "127.0.0.1", store, demo = false, scoresOnly = false, origins = [], trustProxy = false, ...options } = {}) {
  store ??= createMemoryStore({ now: options.now });
  const live = createLive({
    store: scoresOnly ? createSparingStore(store, { now: options.now }) : store,
    together: !scoresOnly,
    demo,
    ...options,
  });

  const server = createServer(async (request, response) => {
    const pathname = pathOf(request);
    try {
      if (pathname === "/") {
        const page = await readFile(join(ROOT, "index.html"), "utf8");
        response.writeHead(200, { ...HEADERS, "content-type": TYPES[".html"] });
        return response.end(page.replace("</head>", `  <meta name="live" content="/live"${scoresOnly ? ' data-board-at="/board" data-scores-only' : ""} />\n  </head>`));
      }
      if (pathname === "/board") {
        const players = await live.board();
        response.writeHead(200, { ...HEADERS, "content-type": "application/json" });
        return response.end(JSON.stringify({ players }));
      }
      if (PAGES.test(pathname)) {
        const page = await readFile(join(ROOT, `${pathname}.html`));
        response.writeHead(200, { ...HEADERS, "content-type": TYPES[".html"] });
        return response.end(page);
      }
      if (!SERVED.test(pathname) || normalize(pathname) !== pathname) throw new Error("not here");
      const file = await readFile(join(ROOT, pathname));
      response.writeHead(200, { ...HEADERS, "content-type": TYPES[extname(pathname)] ?? "application/octet-stream" });
      response.end(file);
    } catch {
      response.writeHead(404, HEADERS).end("Not found");
    }
  });

  const sockets = new WebSocketServer({ noServer: true, maxPayload: LARGEST });
  server.on("upgrade", (request, socket, head) => {
    const { origin, host: asked } = request.headers;
    const welcome = !origin || (URL.canParse(origin) && new URL(origin).host === asked) || origins.includes(origin);
    if (pathOf(request) !== "/live" || !welcome) {
      socket.on("error", () => {}); // they may be gone before they hear
      return socket.end(`HTTP/1.1 ${welcome ? "404 Not Found" : "403 Forbidden"}\r\nconnection: close\r\n\r\n`);
    }
    // The proxy adds who it heard from at the end. What is before that, anybody can write.
    const passed = trustProxy && request.headers["x-forwarded-for"]?.split(",").at(-1).trim();
    sockets.handleUpgrade(request, socket, head, (ws) => live.accept(ws, { address: passed || request.socket.remoteAddress }));
  });

  await new Promise((done, failed) => server.once("error", failed).listen(port, host, done));
  const pilots = demo ? startDemo(live) : [];
  return {
    live,
    store,
    port: server.address().port,
    async close() {
      for (const stop of pilots) stop();
      await live.close();
      await store.close();
      server.closeAllConnections();
      await new Promise((done) => server.close(done));
    },
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { PORT, HOST, REDIS_URL, ORIGINS, TRUST_PROXY, SCORES_ONLY } = process.env;
  const demo = process.argv.includes("--demo");
  let store;
  if (REDIS_URL && !demo) {
    const [{ Redis }, { createRedisStore }] = await Promise.all([import("ioredis"), import("./redis.js")]);
    store = createRedisStore({ redis: new Redis(REDIS_URL, { maxRetriesPerRequest: 2 }) });
  }
  const server = await startServer({
    store,
    demo,
    port: Number(PORT) || 4173,
    host: HOST,
    origins: ORIGINS?.split(",").map((o) => o.trim()),
    trustProxy: TRUST_PROXY === "1",
    scoresOnly: SCORES_ONLY === "1" && !demo,
  });
  const kept = demo ? "pretend players" : store ? "players kept in Redis" : "players kept in memory";
  console.log(`Orrery is at http://${HOST || "localhost"}:${server.port}, with ${kept}.`);
  for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => server.close().then(() => process.exit(0)));
}
