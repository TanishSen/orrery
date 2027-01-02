// The live game: who is here, what they are flying, and who is ahead. It works with
// any WebSocket that behaves like the ones from `ws`, and keeps what has to last in
// a store, so many of these can run side by side.
//
// With `together: false` nobody sees who else is playing, and the server only keeps
// scores. That asks far less of the database: see server/sparing.js.
//
// Nothing a browser says about its score is believed. It is handed the seed of its
// next game, says when the player let go, and the same game is flown again here.
//
// With `together: false` a browser may hang up while it flies, and say it all at the end. A
// server that is paid for by the time anybody is connected then costs next to nothing.

import { createHash, randomBytes, randomInt } from "node:crypto";
import { nameId, tidyName } from "../src/names.js";
import { pinProblem } from "../src/pins.js";
import { freeName, nameTrouble } from "./names.js";
import { matches, scramble } from "./pins.js";
import { DAY, NOBODY, PIECE, TRIP_LIFE, dayOf } from "./rules.js";
import { RULES, VERSION } from "./versions.js";

export { VERSION };
export const LARGEST = 64 * 1024; // of one message, in bytes. A long trip is about 20 KB
const STEPS = 120; // a second
const MILESTONE = 25; // points between one mention and the next
const STRETCH = 100 * STEPS; // flown again in one go, before anybody else gets a turn

const TIMES = {
  flush: 300, // changes are gathered for this long before everybody hears
  refresh: 15_000, // how often each player is written down as still here
  lease: 40_000, // how long that lasts, if a server stops without a word
  grace: 45_000, // how long a player who lost their connection keeps their place
  silence: 45_000, // a connection this quiet is dead
  flying: 30_000, // without letting go for this long, nobody is really playing
  idle: 60_000,
  ask: 15_000, // how long a lost trip waits for the player to carry on. The page asks for ten seconds
  turn: 0, // when to ask a browser to connect again. 0 is never
};

const LIMITS = {
  visits: 300, // connections a minute from one address. Many phones can share one
  joins: 60, // new players in ten minutes from one address
  renames: 6, // new names in ten minutes for one player
  pins: 5, // new PINs in ten minutes for one player
  signins: 15, // PINs tried in ten minutes from one address
  reports: 10, // names reported in ten minutes by one player
  tries: 10, // wrong PINs in a day for one player, from anywhere
  burst: 40, // messages at once from one connection
  each: 15, // and how many more it may send each second
};

const REASONS = ["rude", "private", "unfair"]; // why somebody reports a name

const hash = (text) => createHash("sha256").update(text).digest("hex");
const whole = (n, most) => Number.isInteger(n) && n >= 0 && n <= most;
const breathe = () => new Promise((done) => setImmediate(done));
const hangUp = (socket) => (socket.terminate ? socket.terminate() : socket.close());

export function createLive({ store, demo = false, together = true, times = {}, limits = {}, rules = RULES, log = console.error, now = Date.now }) {
  const T = { ...TIMES, ...times };
  const L = { ...LIMITS, ...limits };
  const LIFE = (store.life ?? TRIP_LIFE) - 60_000; // of a trip, and a minute less than the store keeps it
  const conns = new Set();
  let seen = NOBODY; // the newest thing everybody should see
  let sent = ""; // what the browsers have
  let news = [];
  let unheard = []; // news that everybody is about to be told
  let stale = false; // the store can't be reached
  let deaf = null; // a promise while listening is being set up, and what stops it
  let refreshing = null;

  // --- Everybody's view -----------------------------------------------------

  let changes = new Map(); // connection id -> the last change
  let waiting = null;
  let flushing = Promise.resolve();

  function schedule() {
    waiting ??= setTimeout(flush, T.flush);
  }

  function flush() {
    clearTimeout(waiting);
    waiting = null;
    if (!together) {
      news = [];
      return flushing;
    }
    flushing = flushing.then(async () => {
      const batch = [...changes.values()];
      const told = news;
      const day = dayOf(now());
      changes = new Map();
      news = [];
      try {
        // A score from just before midnight isn't one of today's.
        const { gone, ...next } = await store.update(batch.map((c) => (c.day === day ? c : { ...c, score: 0 })), told);
        setStale(false);
        for (const id of gone) dismiss(id); // in case the news of it was missed
        const fresh = next.news.length || plain(next) !== plain(seen);
        show(next);
        if (fresh) await store.publish(next);
      } catch (error) {
        log("Orrery live, saving:", error);
        setStale(true);
        for (const change of batch) if (!changes.has(change.conn)) changes.set(change.conn, change);
        waiting ??= setTimeout(flush, 2000);
      }
    });
    return flushing;
  }

  const plain = ({ v, news: _, ...rest }) => JSON.stringify(rest);

  // However many servers there are, nobody is told more often than every `flush`.
  let telling = null;
  let toldAt = -Infinity;
  function show(next) {
    if (next.v <= seen.v) return;
    if (next.boards !== seen.boards) tellBoard();
    seen = next;
    unheard.push(...next.news);
    telling ??= setTimeout(tell, Math.max(0, toldAt + T.flush - performance.now()));
    tellRanks();
  }

  function tell() {
    telling = null;
    toldAt = performance.now();
    const { v, boards, ...view } = { ...seen, news: unheard.slice(-8) };
    unheard = [];
    const text = JSON.stringify({ t: "live", ...view });
    if (text === sent) return;
    sent = text;
    for (const conn of conns) if (conn.greeted) conn.write(text);
  }

  function setStale(value) {
    if (stale === value) return;
    stale = value;
    for (const conn of conns) if (conn.greeted) conn.send({ t: "stale", stale });
    if (stale) return;
    // The browsers may have cleared everything meanwhile, so they get it all again.
    sent = "";
    for (const conn of conns) conn.rank = "";
    tellBoard();
  }

  // Signs a player out wherever they are still connected.
  function dismiss(id) {
    for (const conn of conns) if (conn.player?.id === id) conn.socket.close(4001, "Forgotten");
  }

  async function tellBoard() {
    try {
      const text = JSON.stringify({ t: "board", players: await store.board() });
      for (const conn of conns) if (conn.greeted) conn.write(text);
    } catch (error) {
      log("Orrery live, board:", error);
    }
  }

  // Tells players outside the top where they stand, a little less often.
  let ranking = null;
  function tellRanks() {
    if (!together) return;
    ranking ??= setTimeout(async () => {
      ranking = null;
      const below = [...conns].filter((c) => c.player && !seen.top.some((p) => p.id === c.player.id));
      if (!below.length) return;
      try {
        const ranks = await store.ranks(below.map((c) => c.player.id));
        below.forEach((conn, i) => {
          const text = JSON.stringify({ t: "rank", ...ranks[i] });
          if (conn.rank !== text) conn.write((conn.rank = text));
        });
      } catch (error) {
        log("Orrery live, ranks:", error);
      }
    }, T.flush * 4);
  }

  // Listens to the other servers while anybody is here.
  function wake() {
    refreshing ??= setInterval(refresh, T.refresh);
    if (!together) return;
    deaf ??= store.subscribe((said) => (said.gone ? dismiss(said.gone) : show(said)), () => conns.size && !stale && flush()).catch((error) => {
      log("Orrery live, listening:", error);
      deaf = null;
      setStale(true);
    });
    return deaf;
  }

  async function rest() {
    clearInterval(refreshing);
    refreshing = null;
    const stop = deaf;
    deaf = null;
    (await stop)?.();
  }

  function refresh() {
    if (!deaf) wake();
    for (const conn of conns) {
      if (now() - conn.heardAt > T.silence) hangUp(conn.socket);
      else if (conn.player) sit(conn);
    }
    flush();
  }

  // --- One player -----------------------------------------------------------

  // What somebody is doing. A game only counts as being played while its releases
  // keep coming; the browser is only asked about the time between games.
  function doing(conn) {
    if (conn.trip) return now() - conn.flownAt < T.flying ? "playing" : "idle";
    if (now() - conn.busyAt > T.idle) return "idle";
    if (conn.resting) return "finished";
    return conn.flown ? "active" : "joined";
  }

  // Yesterday's best doesn't count towards today.
  function newDay(conn) {
    const day = dayOf(now());
    if (conn.day !== day) Object.assign(conn, { day, score: 0, scoredAt: now() });
  }

  function sit(conn, { state = doing(conn), fresh = false } = {}) {
    newDay(conn);
    if (!together) return;
    const was = changes.get(conn.id);
    changes.set(conn.id, {
      id: conn.player.id,
      conn: conn.id,
      state,
      run: conn.trip?.game.score ?? 0,
      score: conn.score,
      at: conn.scoredAt,
      day: conn.day,
      lease: state === "disconnected" ? T.grace : T.lease,
      fresh: fresh || Boolean(was?.fresh),
    });
    schedule();
  }

  async function issue(conn) {
    // A signed ticket doesn't have to be written down.
    const game = store.ticket ? await store.ticket() : { id: randomBytes(12).toString("base64url"), seed: randomInt(2 ** 31), at: now() };
    if (!store.ticket) await store.openTrip(game);
    conn.game = game;
    return { id: game.id, seed: game.seed };
  }

  // The game a browser already has, if it may go on with it. It may have ended just
  // as the last connection did, and then the player hasn't heard how it went.
  async function keep(conn, id) {
    const game = typeof id === "string" && id.length < 40 ? await store.trip(id) : null;
    const mine = game && (!game.player || game.player === conn.player?.id);
    if (!mine || game.done) {
      const over = mine && game.score !== null ? { game: id, score: game.score } : undefined;
      return { game: await issue(conn), over };
    }
    conn.game = game;
    return { game: { id: game.id, seed: game.seed } };
  }

  // Writes down how far a trip has got, so that it can only go on from there.
  async function park(conn) {
    const { trip, game } = conn;
    unask(conn);
    conn.trip = null;
    if (trip) await store.hold(game.id, trip.releases, trip.now, trip.lives.slice(0, trip.lived));
  }

  // Flies a trip on, a stretch at a time. Returns false if it could not have happened.
  async function flyOn(trip, until) {
    for (;;) {
      if (!trip.fly(Math.min(until, trip.now + STRETCH))) return false;
      if (trip.now >= until || trip.result) return true;
      await breathe();
    }
  }

  // Notes a score, and says so when it is worth mentioning.
  function scored(conn, score) {
    newDay(conn);
    if (score > conn.score) Object.assign(conn, { score, scoredAt: now() });
    const mark = Math.floor(score / MILESTONE);
    if (mark <= conn.marks) return;
    conn.marks = mark;
    news.push({ kind: "mark", id: conn.player.id, name: conn.player.name, score: mark * MILESTONE });
  }

  // How many steps can have been flown since then, with a little to spare.
  const possible = (since) => ((now() - since) / 1000) * STEPS * 1.02 + 3 * STEPS;

  async function giveUp(conn, reason) {
    const { id } = conn.game;
    unask(conn);
    await store.drop(id);
    conn.trip = null;
    conn.send({ t: "void", game: id, reason, next: await issue(conn) });
    sit(conn);
  }

  const hears = {
    async hello(conn, { token, game, v: version = VERSION }) {
      if (conn.greeted) return;
      // Trips flown by rules that aren't known here wouldn't add up.
      if (!Object.hasOwn(rules, version)) return conn.bar(4002, "Another version");
      conn.rules = rules[version];
      conn.token = typeof token === "string" ? hash(token) : null;
      conn.player = conn.token ? await store.find(conn.token) : null;
      const { game: next, over } = await keep(conn, game);
      if (conn.player) news.push({ kind: "join", id: conn.player.id, name: conn.player.name });
      if (conn.player) sit(conn, { fresh: true });
      const [board] = await Promise.all([store.board(), flush()]);
      const { v, boards, news: _, ...view } = seen;
      conn.greeted = true;
      conn.send({ t: "welcome", version: VERSION, demo, stale, me: conn.player, game: next, over, board, everybody: true, brief: !together, live: view });
      tellRanks();
    },

    async join(conn, { name }) {
      if (!conn.greeted) return;
      const problem = nameTrouble(name);
      if (problem) return conn.send({ t: "refused", problem });
      const tidy = tidyName(name);
      let token;
      if (conn.player) {
        if (conn.player.name !== tidy) {
          if (await store.tooMany("rename", conn.player.id, L.renames, 600)) {
            return conn.send({ t: "refused", problem: "That is a lot of names. Try again in ten minutes." });
          }
          const player = await store.rename(conn.player.id, tidy, nameId(tidy));
          if (!player) return refuseTaken(conn, tidy);
          conn.player = player;
          if (!together) tellBoard();
        }
      } else {
        if (await store.tooMany("join", conn.address, L.joins, 600)) {
          return conn.send({ t: "refused", problem: "Too many new players from here. Try again in ten minutes." });
        }
        token = randomBytes(32).toString("base64url");
        const player = await store.register({ id: randomBytes(9).toString("base64url"), token: hash(token), name: tidy, nameId: nameId(tidy) });
        if (!player) return refuseTaken(conn, tidy);
        conn.player = player;
        conn.token = hash(token);
        news.push({ kind: "join", id: player.id, name: player.name });
      }
      conn.busyAt = now();
      sit(conn, { fresh: true });
      conn.send({ t: "joined", me: conn.player, token });
    },

    // A piece of the list of everybody who ever scored, from the one after `from` on. The
    // first piece also says where they stand themselves.
    async everybody(conn, { from }) {
      if (!conn.greeted) return;
      if (!whole(from, 1e9) || from % PIECE) return conn.strike();
      try {
        const [piece, place] = await Promise.all([store.everybody(from), !from && conn.player ? store.place(conn.player.id) : null]);
        conn.send({ t: "everybody", from, ...piece, place });
      } catch (error) {
        log("Orrery live, everybody:", error);
        conn.send({ t: "everybody", from, stale: true });
      }
    },

    // A name that shouldn't be shown to everybody. It is for a person to look at, and
    // changes nothing by itself, or a few friends could take anybody's name away.
    async report(conn, { id, why }) {
      if (!conn.player) return;
      if (typeof id !== "string" || id.length > 40 || id === conn.player.id || !REASONS.includes(why)) return conn.strike();
      const many = await store.tooMany("report", conn.player.id, L.reports, 600);
      if (!many && (await store.report(id, conn.player.id, why))) log(`Orrery live: a name was reported (${why})`);
      conn.send({ t: "reported", id, problem: many ? "That is a lot of reports. Try again in ten minutes." : undefined });
    },

    // Sets the PIN that lets them in on another device. All other devices are signed out,
    // in case somebody else knew the old one.
    async pin(conn, { pin }) {
      if (!conn.player) return;
      const problem =
        pinProblem(pin) || ((await store.tooMany("pins", conn.player.id, L.pins, 600)) && "That is a lot of PINs. Try again in ten minutes.");
      if (problem) return conn.send({ t: "pin", problem });
      const player = await store.setPin(conn.player.id, await scramble(pin), conn.token);
      if (!player) return conn.send({ t: "pin", problem: "This device was signed out. Load the page again." });
      conn.player = player;
      for (const other of conns) if (other.player?.id === player.id && other.token !== conn.token) other.socket.close(4003, "Signed out");
      conn.send({ t: "pin", me: player });
    },

    // Somebody who already plays, on a new device. The name is no secret, so only the PIN
    // counts, and there are few tries at it.
    async signin(conn, { name, pin }) {
      if (!conn.greeted || conn.trip) return;
      const no = (problem) => conn.send({ t: "signin", problem });
      if (typeof name !== "string" || typeof pin !== "string" || !/^[0-9]{6}$/.test(pin)) return no("Type your name and the 6 digits of your PIN.");
      if (await store.tooMany("signin", conn.address, L.signins, 600)) return no("Too many tries from here. Try again in ten minutes.");
      const found = await store.pinOf(nameId(name));
      // Counted before it is checked, so that many at once don't slip through.
      if (found && (await store.tries(found.id, DAY / 1000)) > L.tries) return no("Too many wrong PINs for this name today. Try again tomorrow.");
      const right = await matches(pin, found?.pin);
      const token = randomBytes(32).toString("base64url");
      const player = found && right ? await store.signIn(found.id, found.pin, hash(token)) : null;
      if (!player) return no("That name and PIN don't go together.");
      await store.forgive(player.id);
      await stepOut(conn);
      conn.player = player;
      conn.token = hash(token);
      conn.busyAt = now();
      sit(conn, { fresh: true });
      conn.send({ t: "signin", me: player, token });
    },

    // Only for somebody who can come back.
    async signout(conn) {
      if (!conn.player?.pin || conn.trip) return;
      const { token } = conn;
      const { id } = conn.player;
      await stepOut(conn);
      await store.signOut(id, token);
      for (const other of conns) if (other !== conn && other.token === token) other.socket.close(4003, "Signed out");
      conn.token = null;
      conn.send({ t: "forgotten", next: await issue(conn) });
    },

    // `v` says which rules a trip was flown by, when they are not the ones this line said
    // hello with: one that was saved on the device before an update.
    async start(conn, { game, wide, start, v }) {
      if (!conn.player || conn.game?.id !== game) return;
      if (conn.trip) return;
      if (v !== undefined && !Object.hasOwn(rules, v)) return giveUp(conn, "That trip could not be checked.");
      const by = v === undefined ? conn.rules : rules[v];
      if (!by.isStart({ seed: conn.game.seed, wide, start })) return conn.strike();
      if (start > possible(conn.game.at)) return giveUp(conn, "That trip could not be checked.");
      for (const other of conns) if (other !== conn && other.game?.id === game) await park(other);
      const begun = await store.begin(game, conn.player.id, { wide, start });
      if (!begun) return (await ended(conn)) || giveUp(conn, "That game was already used.");
      conn.game = begun;
      // Whatever was flown on an earlier connection stays as it was.
      const trip = new by.Trip(begun);
      trip.releases = begun.releases;
      trip.lives = begun.lives;
      // The ones it carried on with before were paid for then.
      trip.may = () => trip.lived < begun.lives.length || starsOf(conn, trip) > 0;
      if (!(await flyOn(trip, begun.step))) return giveUp(conn, "That trip could not be checked.");
      conn.trip = trip;
      conn.marks = Math.max(conn.marks, Math.floor(trip.game.score / MILESTONE)); // that was said when it was scored
      conn.flownAt = conn.busyAt = now();
      conn.resting = false;
      if (trip.result) return lost(conn, trip);
      sit(conn, { fresh: true });
    },

    // `releases` are the ones from number `from` on, and the player has flown
    // `step` steps without letting go again. `lives` is when they carried on.
    async fly(conn, { game, from, releases, step, lives = [] }) {
      const { trip } = conn;
      if (!trip || conn.game.id !== game) return;
      const { HOUR, MOST_RELEASES, isLives } = conn.rules;
      if (!whole(from, MOST_RELEASES) || !whole(step, Number.MAX_SAFE_INTEGER) || !Array.isArray(releases) || !isLives(lives)) return conn.strike();
      if (step > HOUR) return giveUp(conn, "That trip was too long to check.");
      if (now() - conn.game.begun > LIFE) return (await ended(conn)) || giveUp(conn, "That trip was open for too long.");
      const carries = lives.length > trip.lives.length;
      if (trip.result && !carries) return; // it waits for an answer
      if (carries) await countStars(conn);
      if (conn.trip !== trip) return;
      const known = trip.releases.length;
      if (from > known) return conn.send({ t: "again", game });
      const more = releases.slice(known - from);
      const same = releases.slice(0, known - from).every((n, i) => n === trip.releases[from + i]);
      if (same && !more.length && !carries && step <= trip.now) return; // nothing new

      let least = Math.max(trip.start, trip.now, (trip.releases.at(-1) ?? -1) + 1);
      const inOrder = more.every((n) => {
        const good = whole(n, step) && n >= least;
        least = n + 1;
        return good;
      });
      const livesFit = trip.lives.every((n, i) => n === lives[i]) && (!carries || lives.at(-1) >= trip.now);
      if (!same || !inOrder || !livesFit || known + more.length > MOST_RELEASES) return giveUp(conn, "That trip could not be checked.");
      // Nobody can have flown for longer than it is since they began. The news of that
      // can be late, when a connection was lost just then, so this only has to wait.
      const early = step - Math.max(0, trip.start) - possible(conn.game.begun);
      if (early > 0) return conn.send({ t: "wait", game, ms: Math.ceil((early / STEPS) * 1000) });

      const before = trip.game.score;
      trip.lives = lives;
      if (trip.result) {
        if (!trip.revive()) return finish(conn, trip); // there is no star for it
        unask(conn);
      }
      trip.releases.push(...more);
      const flown = await flyOn(trip, step);
      if (conn.trip !== trip) return; // it goes on over another connection
      if (!flown) {
        // They carried on with a star that isn't there any more. Until then it was a good trip.
        if (trip.result && trip.lives[trip.lived] === trip.now) return finish(conn, trip);
        return giveUp(conn, "That trip could not be checked.");
      }
      if (more.length || carries) conn.flownAt = conn.busyAt = now();
      if (trip.result) return lost(conn, trip);
      const { score } = trip.game;
      if (score > before) scored(conn, score);
      if (score > before || more.length) sit(conn);
    },

    // They won't carry on.
    async done(conn, { game }) {
      if (conn.trip?.result && conn.game.id === game) await finish(conn, conn.trip);
    },

    async beat(conn, { doing: where, still }) {
      if (Number.isFinite(still) && still >= 0) conn.busyAt = Math.max(conn.busyAt, now() - still);
      conn.resting = where === "over";
      conn.send({ t: "beat" });
    },

    async forget(conn) {
      if (!conn.player) return;
      const { id } = conn.player;
      unask(conn);
      conn.player = conn.trip = null;
      conn.score = conn.marks = 0;
      changes.delete(conn.id);
      await store.forget(id);
      dismiss(id); // the store tells the other servers
      conn.send({ t: "forgotten", next: await issue(conn) });
      flush();
      if (!together) tellBoard();
    },
  };

  async function refuseTaken(conn, name) {
    // It was taken away for good, and so would one just like it.
    if (await store.removed(nameId(name))) return conn.send({ t: "refused", problem: "Pick another name." });
    const other = await freeName(name, store);
    conn.send({ t: "refused", problem: `Somebody else is ${name}.${other ? ` ${other} is free.` : " Pick another."}`, other });
  }

  // Whoever was playing here isn't any more, but keeps everything.
  async function stepOut(conn) {
    if (!conn.player) return;
    sit(conn, { state: "disconnected" });
    await flush();
    Object.assign(conn, { player: null, score: 0, marks: 0, scoredAt: 0, flown: false, resting: false, rank: "" });
  }

  // They may have used one on another device since.
  async function countStars(conn) {
    if (conn.player.stars) conn.player = { ...conn.player, stars: await store.stars(conn.player.id) };
  }

  // The stars somebody could use now, with the ones from this trip.
  const starsOf = (conn, trip) => (conn.player.stars ?? 0) + conn.rules.earned(trip.game.score, trip.game.seed) - trip.lived;

  // The comet is lost. Whoever has a star may carry on, and has a moment to say so.
  async function lost(conn, trip) {
    const { MOST_LIVES } = conn.rules;
    if (trip.lived < MOST_LIVES && trip.game.score) await countStars(conn);
    if (conn.trip !== trip) return;
    if (trip.lived >= MOST_LIVES || !trip.game.score || starsOf(conn, trip) < 1) return finish(conn, trip);
    scored(conn, trip.game.score);
    sit(conn);
    unask(conn);
    conn.asked = setTimeout(() => conn.then(() => conn.trip === trip && trip.result && finish(conn, trip)), T.ask);
    conn.send({ t: "ask", game: conn.game.id, stars: starsOf(conn, trip) });
  }

  function unask(conn) {
    clearTimeout(conn.asked);
    conn.asked = null;
  }

  async function finish(conn, trip) {
    const { score } = trip.result;
    unask(conn);
    conn.flown = conn.resting = true;
    // The trip may have ended or been given up on another connection. So it is written
    // down before anybody sees the score, and today's place is known after that.
    const me = await store.finish(conn.game.id, conn.player.id, trip.result);
    if (!me) return (await ended(conn)) || giveUp(conn, "That trip could not be checked.");
    conn.trip = null;
    scored(conn, score);
    sit(conn);
    await flush();
    await tellOver(conn, score, (await store.about(me.id)) ?? me);
    if (!together && me.rank) tellBoard();
  }

  // Another connection may have ended the trip first. Then this one only says how it
  // went. Returns false if it didn't count there either.
  async function ended(conn) {
    const trip = await store.trip(conn.game.id);
    if (!trip || trip.score === null || trip.player !== conn.player.id) return false;
    const me = await store.about(conn.player.id);
    if (me) await tellOver(conn, trip.score, me);
    return Boolean(me);
  }

  async function tellOver(conn, score, me) {
    const { id } = conn.game;
    conn.trip = null;
    conn.player = me;
    conn.send({ t: "over", game: id, score, me, next: await issue(conn) });
  }

  // --- One connection -------------------------------------------------------

  // `keepAlive` is given the last of the work, for places that stop a server as soon
  // as nobody is connected.
  function accept(socket, { address = "", keepAlive = () => {} } = {}) {
    const conn = {
      id: randomBytes(6).toString("base64url"),
      socket,
      address: "", // a hash, and only while it's needed to count
      greeted: false,
      player: null,
      token: null, // a hash of the secret they came with
      game: null, // the seed they were given
      rules: null, // the rules they fly by
      trip: null, // the game being flown
      day: "",
      score: 0, // the best on this connection today
      scoredAt: 0,
      marks: 0,
      flown: false,
      resting: false,
      busyAt: now(),
      flownAt: 0,
      heardAt: now(),
      asked: null, // runs out if a lost trip isn't carried on
      moving: false, // to another connection, which we asked for
      strikes: 0,
      tokens: L.burst,
      filledAt: now(),
      write(text) {
        if (socket.readyState !== 1) return;
        if (socket.bufferedAmount > 1e6) return hangUp(socket);
        socket.send(text);
      },
      send: (message) => conn.write(JSON.stringify(message)),
      strike() {
        if (++conn.strikes >= 5) bar(1008, "That made no sense");
      },
    };
    conns.add(conn);

    // Turns somebody away. Whatever else they sent is not read.
    let barred = false;
    function bar(code, reason) {
      barred = true;
      socket.close(code, reason);
    }

    // One message at a time, in the order they came.
    let queued = 0;
    let work = Promise.all([wake(), store.salt().then((salt) => (conn.address = hash(salt + address).slice(0, 24)))])
      .then(async () => {
        if (await store.tooMany("visit", conn.address, L.visits, 60)) bar(1013, "Too many visits");
      })
      .catch(failed);

    conn.bar = bar;
    conn.then = (act) => (work = work.then(act).catch(failed));

    function failed(error) {
      log("Orrery live:", error);
      bar(1011, "The live game can't be reached");
    }

    socket.on("message", (data, binary) => {
      if (barred) return;
      conn.heardAt = now();
      const rested = (conn.heardAt - conn.filledAt) / 1000;
      conn.filledAt = conn.heardAt;
      conn.tokens = Math.min(L.burst, conn.tokens + rested * L.each) - 1;
      if (conn.tokens < 0 || queued > L.burst) return bar(1008, "Too many messages");
      let message;
      try {
        message = binary ? null : JSON.parse(data);
      } catch {}
      const hear = typeof message?.t === "string" && Object.hasOwn(hears, message.t) && hears[message.t];
      if (!hear) return conn.strike();
      queued++;
      work = work
        .then(() => !barred && hear(conn, message))
        .catch(failed)
        .finally(() => queued--);
    });

    // The next connection may be to another server, which hears the trip again from there.
    const carry = async () => {
      conn.moving = true;
      if (!together && conn.trip) {
        const { releases, now: step, lives, lived } = conn.trip;
        await store.hold(conn.game.id, releases, step, lives.slice(0, lived));
      }
    };
    const turn =
      T.turn &&
      setTimeout(() => {
        work = work
          .then(carry)
          .catch((error) => log("Orrery live, moving:", error))
          .then(() => conn.send({ t: "turn" }));
      }, T.turn);

    let gone = false;
    const leave = () => {
      if (gone) return;
      gone = true;
      clearTimeout(turn);
      keepAlive(
        work
          .then(async () => {
            conns.delete(conn);
            if (conn.player) {
              // Nobody is there to carry on, so the trip ends with what it has.
              if (conn.trip?.result && !conn.moving) {
                const { trip } = conn;
                conn.trip = null;
                unask(conn);
                if (await store.finish(conn.game.id, conn.player.id, trip.result)) scored(conn, trip.result.score);
              }
              sit(conn, { state: "disconnected" });
              await park(conn).catch((error) => log("Orrery live, leaving:", error));
              await flush();
            }
            if (!conns.size) await rest();
          })
          .catch((error) => log("Orrery live, leaving:", error)),
      );
    };
    socket.on("close", leave);
    socket.on("error", leave);
  }

  return {
    accept,
    // The best of all time, for a page that isn't connected.
    board: () => store.board(),
    get size() {
      return conns.size;
    },
    async close() {
      for (const conn of conns) conn.socket.close(1012, "Restarting");
      for (let i = 0; conns.size && i < 40; i++) await new Promise((done) => setTimeout(done, 25));
      for (const conn of conns) hangUp(conn.socket);
      await flushing;
      clearTimeout(waiting);
      clearTimeout(telling);
      clearTimeout(ranking);
      await rest();
    },
  };
}
