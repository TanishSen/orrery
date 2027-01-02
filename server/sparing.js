// Stands between the live server and its store, and asks the store as little as it
// can. A database that bills every command is then only used to learn who somebody
// is, to give out a name, to write down how a trip ended, to read the board about
// once a minute, and to read the whole list where somebody looks at it. Everything else stays
// in this process.
//
// Games are handed out on signed tickets (tickets.js). So nothing has to be written down when
// one begins, and a browser can hang up, fly, and hand the trip in to any other server.
//
// It is for scores alone. Who is playing right now isn't shared between servers, so
// it goes with `together: false` in server/live.js.

import { randomBytes } from "node:crypto";
import { SHOWN, TICKET_LIFE, TRIP_LIFE } from "./rules.js";
import { createTickets } from "./tickets.js";

const FRESH = 60_000; // how long the board is believed before asking whether it changed, and a piece of the list
const WHOLE = 60 * 60_000; // it is read again after this long anyway, which also forgets old players
const KNOWN = 10 * 60_000; // how long a player is remembered after they were last looked up

export function createSparingStore(store, { now = Date.now } = {}) {
  const players = new Map(); // id -> player
  const tokens = new Map(); // a hash of the token -> { id, until }
  const trips = new Map(); // the ones being flown on a connection to this server
  const counts = new Map(); // for the limits
  const salt = randomBytes(16).toString("hex");
  let rows = null; // the board
  let change = null; // the store's count of changes to it
  let askedAt = -Infinity;
  let readAt = -Infinity;
  let asking = null;
  let sweptAt = now();
  let signing = null; // the tickets, once the key is here
  const lists = new Map(); // pieces of the whole list, and places on it, as they were just now

  function sweep() {
    const time = now();
    if (time - sweptAt < 60_000) return;
    sweptAt = time;
    for (const list of [trips, counts, tokens, lists]) for (const [key, { until }] of list) if (until < time) list.delete(key);
    const known = new Set([...tokens.values()].map(({ id }) => id));
    for (const id of players.keys()) if (!known.has(id)) players.delete(id);
  }

  async function read() {
    try {
      const latest = await store.changes();
      if (!rows || latest !== change || now() - readAt > WHOLE) {
        rows = await store.board();
        change = latest;
        readAt = now();
      }
    } catch (error) {
      if (!rows) throw error; // the last one known is better than none
    }
    askedAt = now();
    return rows;
  }

  function board() {
    if (rows && now() - askedAt < FRESH) return Promise.resolve(rows);
    return (asking ??= read().finally(() => (asking = null)));
  }

  // However many look at the same piece of the list, it is read once.
  function lately(key, read) {
    const old = lists.get(key);
    if (old && old.until > now()) return old.value;
    const value = read();
    lists.set(key, { value, until: now() + FRESH });
    value.catch(() => lists.get(key)?.value === value && lists.delete(key));
    return value;
  }

  // What this server has changed itself is read again at once.
  function changed() {
    askedAt = -Infinity;
    lists.clear();
  }

  function know(player, token) {
    if (!player) return null;
    players.set(player.id, player);
    if (token) tokens.set(token, { id: player.id, until: now() + KNOWN });
    return tell(player.id);
  }

  // What a player is told about themselves. Totals and today's place aren't counted.
  async function tell(id) {
    const player = players.get(id);
    if (!player) return null;
    const { name, best, planets, stars = 0, pin = false } = player;
    const rank = (await board()).findIndex((p) => p.id === id) + 1 || null;
    return { id, name, best, planets, trips: 0, catches: 0, grazes: 0, leaps: 0, stars, pin, rank, today: 0, rankToday: null };
  }

  const tickets = () =>
    (signing ??= store.key().then(createTickets).catch((error) => {
      signing = null;
      throw error;
    }));

  const copy = (trip) => ({ ...trip, releases: [...trip.releases], lives: [...trip.lives] });

  // A trip that nothing is known of here, as its ticket tells it.
  async function unflown(id) {
    const ticket = (await tickets()).read(id);
    if (!ticket || now() - ticket.at > TICKET_LIFE) return null;
    return { ...ticket, player: null, releases: [], lives: [], step: 0, done: false, score: null };
  }

  const player = async (id) => {
    if (!players.has(id)) {
      const found = await store.about(id);
      if (found) players.set(id, found);
    }
    return players.get(id) ?? null;
  };

  return {
    async about(id) {
      await player(id);
      return tell(id);
    },

    async find(token) {
      const known = tokens.get(token);
      if (known && known.until > now() && players.has(known.id)) {
        // Another server may have counted a trip since, or signed this device out.
        const has = await store.check(token, known.id);
        if (has && players.has(known.id)) {
          Object.assign(players.get(known.id), has);
          return tell(known.id);
        }
        tokens.delete(token);
      }
      return know(await store.who(token), token);
    },
    register: async (who) => know(await store.register(who), who.token),

    async rename(id, name, nameId) {
      const renamed = await store.rename(id, name, nameId);
      if (!renamed) return null;
      changed();
      return know({ ...renamed, ...players.get(id), name });
    },

    async setPin(id, pin, token) {
      const player = await store.setPin(id, pin, token);
      if (!player) return null;
      for (const [other, known] of tokens) if (known.id === id && other !== token) tokens.delete(other);
      return know(player, token);
    },
    pinOf: (nameId) => store.pinOf(nameId),
    async signIn(id, pin, token) {
      return know(await store.signIn(id, pin, token), token);
    },
    async signOut(id, token) {
      tokens.delete(token);
      await store.signOut(id, token);
    },
    tries: (id, seconds) => store.tries(id, seconds),
    forgive: (id) => store.forgive(id),
    async stars(id) {
      const stars = await store.stars(id);
      if (players.has(id)) players.get(id).stars = stars;
      return stars;
    },

    async forget(id) {
      await store.forget(id);
      players.delete(id);
      for (const [token, known] of tokens) if (known.id === id) tokens.delete(token);
      changed();
    },
    taken: (names) => store.taken(names),
    removed: (nameId) => store.removed(nameId),
    report: (id, by, why) => store.report(id, by, why),

    life: TICKET_LIFE, // how long after its ticket a trip has to be over

    async ticket() {
      sweep();
      return (await tickets()).make(now());
    },

    async trip(id) {
      const trip = trips.get(id);
      return trip ? copy(trip) : unflown(id);
    },

    // When the player says that the trip began doesn't matter. It can't have been before
    // they had the ticket, and somebody who cheats would say that it was just then.
    async begin(id, who, { wide, start }) {
      let trip = trips.get(id);
      if (!trip) {
        const fresh = await unflown(id);
        if (!fresh) return null;
        trips.set(id, (trip = trips.get(id) ?? fresh));
      }
      if (trip.done || (trip.player && trip.player !== who)) return null;
      if (!trip.player) Object.assign(trip, { player: who, wide, start, begun: trip.at });
      trip.until = now() + TRIP_LIFE;
      return copy(trip);
    },

    // How far it got on a connection that ended. Another server hears it all again from the
    // browser.
    async hold(id, releases, step, lives = []) {
      const trip = trips.get(id);
      if (!trip?.player || trip.done) return;
      if (step > trip.step || (step === trip.step && releases.length > trip.releases.length)) Object.assign(trip, { releases: [...releases], step, lives: [...lives] });
    },

    // Life stars and best scores are written down, and that the ticket is used. Everybody is
    // on the list, so that goes for every best score, not just for the ones on the board.
    async finish(id, who, result) {
      const trip = trips.get(id);
      if (!trip || trip.done || trip.player !== who) return null;
      trip.done = true; // at once, so that it can't count twice
      let landed;
      try {
        landed = await store.land(id, who, result, trip.at + TICKET_LIFE - now());
      } catch (error) {
        trip.done = false;
        throw error;
      }
      if (!landed) {
        players.delete(who); // forgotten meanwhile
        return null;
      }
      const { flown, ...has } = landed;
      // It was over before, at another server. What it scored there stands.
      if (flown) {
        if (flown.player === who) trip.score = flown.score;
        players.delete(who); // and what is known of them here is old
        return null;
      }
      trip.score = result.score;
      const me = await player(who);
      if (!me) return null;
      if (has.best > me.best) {
        lists.clear();
        if (!rows || rows.length < SHOWN || has.best > rows.at(-1).score) askedAt = -Infinity;
      }
      Object.assign(me, has);
      return tell(who);
    },

    async drop(id) {
      const trip = trips.get(id);
      if (trip) trip.done = true;
    },

    board,
    async everybody(from) {
      const first = await lately(0, () => store.everybody(0));
      if (!from) return first;
      return from < first.total ? lately(from, () => store.everybody(from)) : { total: first.total, players: [] };
    },
    place: (id) => lately(id, () => store.place(id)),
    salt: async () => salt,
    async tooMany(what, who, most, seconds) {
      const key = `${what} ${who}`;
      let count = counts.get(key);
      if (!count || count.until < now()) counts.set(key, (count = { n: 0, until: now() + seconds * 1000 }));
      return ++count.n > most;
    },
    close: () => store.close(),
  };
}
