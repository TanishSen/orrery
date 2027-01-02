// Keeps everything in this process. For development, tests, and a single server
// that may forget. server/redis.js does the same for many servers at once.

import { randomBytes } from "node:crypto";
import { DEVICES, KEEP, NOBODY, PIECE, SHOWN, TICKET_LIFE, TOP, TRIP_LIFE, dayOf, rankEver, rankToday } from "./rules.js";

const byValue = (a, b) => b.value - a.value || (a.id < b.id ? 1 : -1);

export function createMemoryStore({ now = Date.now } = {}) {
  const players = new Map(); // id -> player
  const tokens = new Map(); // a hash of the token -> id
  const names = new Map(); // name id -> player id, or "removed"
  const trips = new Map();
  const seats = new Map(); // player id -> who is here, and what they are doing
  const flown = new Map(); // trips on signed tickets that are over -> { player, score, until }
  const reported = new Map(); // player id -> { at, whys } of those whose names were reported
  const counts = new Map(); // for the limits
  const hearers = new Set();
  let today = { day: "", scores: new Map() };
  let v = 0;
  let boards = 0;
  const salt = randomBytes(16).toString("hex");
  const key = randomBytes(32).toString("base64url");

  function scores() {
    const day = dayOf(now());
    if (today.day !== day) today = { day, scores: new Map() };
    return today.scores;
  }

  const ranked = () => [...scores()].map(([id, value]) => ({ id, value })).sort(byValue);
  const ever = () => [...players.values()].filter((p) => p.best).map((p) => ({ id: p.id, value: p.value })).sort(byValue);
  const place = (list, id) => list.findIndex((p) => p.id === id) + 1 || null;

  function shown({ id }) {
    const { name, best, planets } = players.get(id);
    return { id, name, score: best, planets };
  }

  function sweep() {
    const time = now();
    for (const [id, seat] of seats) {
      if (seat.until > time) continue;
      seats.delete(id);
      if ((scores().get(id) ?? 1) < 1) scores().delete(id);
    }
    for (const [id, trip] of trips) if (trip.until < time) trips.delete(id);
    for (const list of [counts, flown]) for (const [key, { until }] of list) if (until < time) list.delete(key);
    for (const p of players.values()) if (p.seen + KEEP < time) forget(p.id);
  }

  function forget(id) {
    const player = players.get(id);
    if (!player) return;
    if (names.get(player.nameId) === id) names.delete(player.nameId);
    for (const [token, owner] of tokens) if (owner === id) tokens.delete(token);
    counts.delete(`pin ${id}`);
    reported.delete(id);
    players.delete(id);
    seats.delete(id);
    if (scores().delete(id) || player.best) boards++;
  }

  function take(seat) {
    const { id, conn, state, run, fresh, lease } = seat;
    const old = seats.get(id);
    const mine = old?.conn === conn;
    // Somebody who is playing in one tab isn't interrupted by opening another.
    const free = !old || old.state === "disconnected" || (state === "playing" ? fresh || old.state !== "playing" : fresh && old.state !== "playing");
    if (!players.has(id) || !(mine || (state !== "disconnected" && free))) return false;
    seats.set(id, { conn, state, run, until: now() + lease });
    return true;
  }

  function about(id) {
    if (!players.has(id)) return null;
    const { name, best, planets, trips, catches, grazes, leaps, stars, pin } = players.get(id);
    const list = ranked();
    return {
      id, name, best, planets, trips, catches, grazes, leaps, stars, pin: Boolean(pin),
      rank: place(ever(), id),
      today: Math.floor(scores().get(id) ?? 0),
      rankToday: place(list, id),
    };
  }

  function better(player, score, planets) {
    Object.assign(player, { best: score, planets, value: rankEver(score, now()) });
    if (place(ever(), player.id) <= SHOWN) boards++;
  }

  const store = {
    about: async (id) => about(id),
    who: (token) => store.find(token),

    async find(token) {
      const id = tokens.get(token);
      if (!id) return null;
      players.get(id).seen = now();
      return about(id);
    },

    // Gives a new player their name. Returns null when somebody else has it.
    async register({ id, token, name, nameId }) {
      if (names.has(nameId)) return null;
      players.set(id, { id, name, nameId, best: 0, planets: 0, trips: 0, catches: 0, grazes: 0, leaps: 0, stars: 0, seen: now() });
      tokens.set(token, id);
      names.set(nameId, id);
      return about(id);
    },

    async rename(id, name, nameId) {
      const player = players.get(id);
      if (!player || (names.has(nameId) && names.get(nameId) !== id)) return null;
      names.delete(player.nameId);
      names.set(nameId, id);
      Object.assign(player, { name, nameId });
      if (player.best) boards++;
      return about(id);
    },

    // Keeps a scrambled PIN, and signs the player out everywhere but on this device.
    async setPin(id, pin, token) {
      if (!players.has(id) || tokens.get(token) !== id) return null;
      for (const [other, owner] of tokens) if (owner === id && other !== token) tokens.delete(other);
      players.get(id).pin = pin;
      return about(id);
    },

    // The scrambled PIN of whoever has this name, or null.
    async pinOf(nameId) {
      const { id, pin } = players.get(names.get(nameId)) ?? {};
      return pin ? { id, pin } : null;
    },

    // Nothing happens if the PIN was changed just now.
    async signIn(id, pin, token) {
      if (!pin || players.get(id)?.pin !== pin) return null;
      tokens.set(token, id);
      const mine = [...tokens].filter(([, owner]) => owner === id);
      for (const [old] of mine.slice(0, -(DEVICES + 1))) tokens.delete(old);
      return about(id);
    },

    async signOut(id, token) {
      if (tokens.get(token) === id) tokens.delete(token);
    },

    // What a player has now, or null if the token isn't theirs any more.
    async check(token, id) {
      if (tokens.get(token) !== id) return null;
      const { name, best, planets, stars, pin } = players.get(id);
      return { name, best, planets, stars, pin: Boolean(pin) };
    },

    // Counts tries at a PIN, until `forgive`.
    async tries(id, seconds) {
      await store.tooMany("pin", id, 0, seconds);
      return counts.get(`pin ${id}`).n;
    },
    forgive: async (id) => void counts.delete(`pin ${id}`),

    // Whoever is listening is told, so that nobody stays signed in as them.
    async forget(id) {
      forget(id);
      await store.publish({ gone: id });
    },

    // Takes a name away for good.
    async remove(nameId) {
      const id = names.get(nameId);
      const had = players.has(id);
      names.set(nameId, "removed"); // first, so that nobody can take it meanwhile
      if (had) await store.forget(id);
      return had;
    },

    removed: async (nameId) => names.get(nameId) === "removed",

    // Somebody thinks that a name shouldn't be shown. Returns false if nobody has it now.
    async report(id, by, why) {
      if (!players.has(id)) return false;
      const whys = reported.get(id)?.whys ?? new Map();
      reported.set(id, { at: now(), whys: whys.set(by, why) });
      return true;
    },
    // All reported names that nobody has looked at, the latest first.
    async reports() {
      const all = [...reported].map(([id, { at, whys }]) => ({ id, name: players.get(id).name, whys: [...whys.values()], at }));
      return all.sort((a, b) => b.at - a.at);
    },
    // The name is fine.
    settle: async (id) => void reported.delete(id),

    async taken(list) {
      return list.map((nameId) => names.has(nameId));
    },

    async openTrip({ id, seed, at }) {
      trips.set(id, { id, seed, at, player: null, releases: [], lives: [], step: 0, done: false, score: null, until: now() + TRIP_LIFE });
    },

    async trip(id) {
      const trip = trips.get(id);
      return trip ? { ...trip } : null;
    },

    // Ties a trip to a player and to how it began. Only the first start counts.
    async begin(id, player, { wide, start }) {
      const trip = trips.get(id);
      if (!trip || trip.done || (trip.player && trip.player !== player)) return null;
      if (!trip.player) Object.assign(trip, { player, wide, start, begun: now(), until: now() + TRIP_LIFE });
      return { ...trip, releases: [...trip.releases], lives: [...trip.lives] };
    },

    // How far a trip had got when its connection ended.
    async hold(id, releases, step, lives = []) {
      const trip = trips.get(id);
      if (!trip) return;
      if (step > trip.step || (step === trip.step && releases.length > trip.releases.length)) Object.assign(trip, { releases: [...releases], step, lives: [...lives] });
    },

    // Writes down how a trip went, once. Returns null if it was already over.
    async finish(id, playerId, { score, planets, catches, grazes, leaps, stars = 0 }) {
      const trip = trips.get(id);
      const player = players.get(playerId);
      if (!trip || trip.done || trip.player !== playerId || !player) return null;
      Object.assign(trip, { done: true, score });
      player.trips += 1;
      player.catches += catches;
      player.grazes += grazes;
      player.leaps += leaps;
      player.stars = Math.max(0, player.stars + stars);
      if (score > player.best) better(player, score, planets);
      return about(playerId);
    },

    // Ends a trip that was flown on a signed ticket, once. Returns what the player has now,
    // or { flown } with who ended it and the score if that happened before, or null for nobody.
    async land(id, playerId, { score, planets, stars = 0 }, life = TICKET_LIFE) {
      const player = players.get(playerId);
      if (!player) return null;
      if (flown.get(id)?.until > now()) return { flown: { player: flown.get(id).player, score: flown.get(id).score } };
      flown.set(id, { player: playerId, score, until: now() + life });
      if (score > player.best) better(player, score, planets);
      player.stars = Math.max(0, player.stars + stars);
      return { best: player.best, planets: player.planets, stars: player.stars };
    },
    stars: async (id) => players.get(id)?.stars ?? 0,

    // What tickets are signed with, the same for every server.
    key: async () => key,

    // Goes up whenever the board may have changed.
    changes: async () => boards,

    async drop(id) {
      const trip = trips.get(id);
      if (trip) trip.done = true;
    },

    // Notes who is here and what they scored, and returns what everybody should see.
    async update(changes = [], news = []) {
      const heard = news.filter((n) => n.kind !== "join" || !seats.has(n.id));
      for (const seat of changes) {
        const sat = take(seat);
        const had = scores().get(seat.id);
        const value = rankToday(seat.score, seat.at ?? now());
        const better = (seat.score && value > (had ?? 0)) || (had === undefined && sat && seat.state !== "disconnected");
        if (better && players.has(seat.id)) scores().set(seat.id, value);
      }
      const gone = changes.map((s) => s.id).filter((id) => !players.has(id));
      sweep();
      const here = [...seats.values()].filter((s) => s.state !== "disconnected");
      const top = ranked().slice(0, TOP).map(({ id, value }) => {
        const seat = seats.get(id);
        return { id, name: players.get(id).name, score: Math.floor(value), state: seat?.state ?? "gone", run: seat?.run ?? 0 };
      });
      const playing = here.filter((s) => s.state === "playing").length;
      v = Math.max(v + 1, now()); // like the other store, where the count could be lost
      return { ...NOBODY, v, day: today.day, players: scores().size, here: here.length, playing, top, news: heard, boards, gone };
    },

    // Where each of these players stands today.
    async ranks(ids) {
      const list = ranked();
      return ids.map((id) => ({ rank: place(list, id), score: Math.floor(scores().get(id) ?? 0) }));
    },

    board: async () => ever().slice(0, SHOWN).map(shown),

    // A piece of the list of everybody who ever scored, from the one after `from` on.
    async everybody(from) {
      const all = ever();
      return { total: all.length, players: all.slice(from, from + PIECE).map(shown) };
    },
    // Where a player stands on that list, or null.
    place: async (id) => place(ever(), id),

    // Mixed into addresses before they are counted, so a count can't be traced back.
    salt: async () => salt,

    // Counts something, and says whether there has been too much of it.
    async tooMany(what, who, most, seconds) {
      const key = `${what} ${who}`;
      const time = now();
      let count = counts.get(key);
      if (!count || count.until < time) counts.set(key, (count = { n: 0, until: time + seconds * 1000 }));
      return ++count.n > most;
    },

    // What everybody should see, or { gone } when a player was forgotten.
    async publish(message) {
      for (const hear of hearers) hear(message);
    },

    async subscribe(hear) {
      hearers.add(hear);
      return () => hearers.delete(hear);
    },

    async close() {},
  };
  return store;
}
