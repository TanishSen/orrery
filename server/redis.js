// Keeps everything in Redis, so any number of servers show the same game. It takes
// an ioredis client. Each script below runs as one step in the database, so players
// who score at the same moment can't get in each other's way.
//
//   player:<id>     hash    name, best score and totals. Forgotten after a year away
//   token:<hash>    string  the player a secret belongs to. The secret isn't kept
//   tokens:<id>     zset    the secrets of a player's other devices, by when they came
//   name:<name>     string  the player who has a name, or "removed"
//   trip:<id>       hash    the seed a game was given, when, and to whom, and how far
//                           the trip had got when its connection ended. Two hours
//   ever            zset    each player's best score
//   lines           hash    what the lists show of a player, so that many are read at once.
//                           Written when somebody looks, and removed when it changes
//   seen            zset    when each player was last here, to know who to forget
//   day:<date>      zset    each player's best score that day. Two days
//   here            zset    who is here, by when they will be taken to have left
//   seats           hash    what each of them is doing, and on which connection
//   playing, away   set     who is flying, and who has lost their connection
//   flown:<trip>    string  who ended a trip, and their score, so that it counts once. Only
//                           where tickets are signed: nothing else is kept of a trip there
//   key             string  signs the tickets. It never leaves the servers
//   reports:<id>    hash    who reported a player's name, and why. Kept until somebody has
//                           looked at it, or the player is gone
//   reported        zset    the players whose names were reported, by when it was last
//   limit:<...>     string  a count that runs out by itself
//   salt:<date>     string  mixed into addresses before they are counted

import { randomBytes } from "node:crypto";
import { DAY, DEVICES, KEEP, NOBODY, PIECE, SHOWN, TICKET_LIFE, TOP, TRIP_LIFE, counted, dayOf, rankEver, rankToday } from "./rules.js";

const ABOUT = `
local function about(id)
  local p = redis.call('HMGET', K .. 'player:' .. id, 'name', 'best', 'planets', 'trips', 'catches', 'grazes', 'leaps', 'stars', 'pin')
  if not p[1] then return nil end
  local best = redis.call('ZREVRANK', K .. 'ever', id)
  local today = redis.call('ZREVRANK', day, id)
  return cjson.encode({
    id = id, name = p[1], best = tonumber(p[2]), planets = tonumber(p[3]), trips = tonumber(p[4]),
    catches = tonumber(p[5]), grazes = tonumber(p[6]), leaps = tonumber(p[7]), stars = tonumber(p[8] or 0), pin = p[9] and true or false,
    rank = best and best + 1 or cjson.null, rankToday = today and today + 1 or cjson.null,
    today = math.floor(tonumber(redis.call('ZSCORE', day, id) or 0)),
  })
end
local function forget(id)
  local p = redis.call('HMGET', K .. 'player:' .. id, 'nameId', 'token')
  if p[1] and redis.call('GET', K .. 'name:' .. p[1]) == id then redis.call('DEL', K .. 'name:' .. p[1]) end
  if p[2] then redis.call('DEL', K .. 'token:' .. p[2]) end
  for _, token in ipairs(redis.call('ZRANGE', K .. 'tokens:' .. id, 0, -1)) do redis.call('DEL', K .. 'token:' .. token) end
  redis.call('DEL', K .. 'tokens:' .. id, K .. 'player:' .. id, K .. 'reports:' .. id)
  redis.call('ZREM', K .. 'reported', id)
  redis.call('ZREM', K .. 'here', id)
  redis.call('HDEL', K .. 'seats', id)
  redis.call('SREM', K .. 'playing', id)
  redis.call('SREM', K .. 'away', id)
  redis.call('ZREM', day, id)
  redis.call('ZREM', K .. 'ever', id)
  redis.call('HDEL', K .. 'lines', id)
  redis.call('ZREM', K .. 'seen', id)
  redis.call('INCR', K .. 'boards')
end
-- They are here, so they aren't forgotten for another year. Once a day is enough to say so.
local function stay(id, nameId, token, keep, now)
  if tonumber(now) - tonumber(redis.call('ZSCORE', K .. 'seen', id) or 0) < ${DAY} then return end
  redis.call('PEXPIRE', K .. 'player:' .. id, keep)
  redis.call('PEXPIRE', K .. 'token:' .. token, keep)
  redis.call('PEXPIRE', K .. 'tokens:' .. id, keep)
  redis.call('ZADD', K .. 'seen', now, id)
  if redis.call('GET', K .. 'name:' .. nameId) == id then redis.call('PEXPIRE', K .. 'name:' .. nameId, keep) end
end
-- Writes down a better score, and says whether it reached the board.
local function better(id, score, planets, value, shown)
  redis.call('HSET', K .. 'player:' .. id, 'best', score, 'planets', planets)
  redis.call('ZADD', K .. 'ever', value, id)
  if redis.call('ZREVRANK', K .. 'ever', id) < tonumber(shown) then redis.call('INCR', K .. 'boards') end
end
-- The players from one place to another on the list of all time. Some databases bill every
-- call, so however many players there are, it takes two, and two more for each new line.
local function listed(first, last)
  local ranked = redis.call('ZREVRANGE', K .. 'ever', first, last, 'WITHSCORES')
  local ids, rows = {}, {}
  for i = 1, #ranked, 2 do ids[#ids + 1] = ranked[i] end
  if #ids == 0 then return rows end
  local lines = redis.call('HMGET', K .. 'lines', unpack(ids))
  for i, id in ipairs(ids) do
    local row = lines[i] and cjson.decode(lines[i])
    if not row or row.score ~= math.floor(tonumber(ranked[2 * i])) then
      local p = redis.call('HMGET', K .. 'player:' .. id, 'name', 'best', 'planets')
      row = p[1] and { id = id, name = p[1], score = tonumber(p[2]), planets = tonumber(p[3]) }
      if row then redis.call('HSET', K .. 'lines', id, cjson.encode(row)) else redis.call('ZREM', K .. 'ever', id) end
    end
    if row then rows[#rows + 1] = row end
  end
  return rows
end`;

// Every script is given the prefix, the day, and then its own arguments as A.
const script = (body) => `
local K = KEYS[1]
local day = K .. 'day:' .. ARGV[1]
local A = {}
for i = 2, #ARGV do A[i - 1] = ARGV[i] end
${ABOUT}
${body}`;

const SCRIPTS = {
  // id
  About: `return about(A[1])`,

  // token, keep, now
  Find: `
local id = redis.call('GET', K .. 'token:' .. A[1])
if not id then return nil end
local nameId = redis.call('HGET', K .. 'player:' .. id, 'nameId')
if not nameId then return nil end
stay(id, nameId, A[1], A[2], A[3])
return about(id)`,

  // token, keep, now. The same, without the places and the totals
  Who: `
local id = redis.call('GET', K .. 'token:' .. A[1])
if not id then return nil end
local p = redis.call('HMGET', K .. 'player:' .. id, 'nameId', 'name', 'best', 'planets', 'stars', 'pin')
if not p[1] then return nil end
stay(id, p[1], A[1], A[2], A[3])
return cjson.encode({ id = id, name = p[2], best = tonumber(p[3]), planets = tonumber(p[4]), stars = tonumber(p[5] or 0), pin = p[6] and true or false })`,

  // id, token, name, nameId, keep, now
  Register: `
if not redis.call('SET', K .. 'name:' .. A[4], A[1], 'NX', 'PX', A[5]) then return nil end
redis.call('SET', K .. 'token:' .. A[2], A[1], 'PX', A[5])
redis.call('HSET', K .. 'player:' .. A[1], 'name', A[3], 'nameId', A[4], 'token', A[2],
  'best', 0, 'planets', 0, 'trips', 0, 'catches', 0, 'grazes', 0, 'leaps', 0)
redis.call('PEXPIRE', K .. 'player:' .. A[1], A[5])
redis.call('ZADD', K .. 'seen', A[6], A[1])
return about(A[1])`,

  // id, name, nameId, keep
  Rename: `
local old = redis.call('HGET', K .. 'player:' .. A[1], 'nameId')
if not old then return nil end
local owner = redis.call('GET', K .. 'name:' .. A[3])
if owner and owner ~= A[1] then return nil end
if old ~= A[3] and redis.call('GET', K .. 'name:' .. old) == A[1] then redis.call('DEL', K .. 'name:' .. old) end
redis.call('SET', K .. 'name:' .. A[3], A[1], 'PX', A[4])
redis.call('HSET', K .. 'player:' .. A[1], 'name', A[2], 'nameId', A[3])
redis.call('HDEL', K .. 'lines', A[1])
redis.call('INCR', K .. 'boards')
return about(A[1])`,

  // id, pin, the token of the device it was set on. All the others are signed out
  Pin: `
local player, list = K .. 'player:' .. A[1], K .. 'tokens:' .. A[1]
if redis.call('GET', K .. 'token:' .. A[3]) ~= A[1] then return nil end
local first = redis.call('HGET', player, 'token')
if not first and redis.call('EXISTS', player) == 0 then return nil end
if first and first ~= A[3] then redis.call('DEL', K .. 'token:' .. first) end
for _, token in ipairs(redis.call('ZRANGE', list, 0, -1)) do
  if token ~= A[3] then redis.call('DEL', K .. 'token:' .. token) end
end
redis.call('DEL', list)
redis.call('HSET', player, 'pin', A[2], 'token', A[3])
return about(A[1])`,

  // id, pin, token, now, keep, how many devices. Nothing happens if the PIN was
  // changed just now
  SignIn: `
if redis.call('HGET', K .. 'player:' .. A[1], 'pin') ~= A[2] then return nil end
local list = K .. 'tokens:' .. A[1]
redis.call('SET', K .. 'token:' .. A[3], A[1], 'PX', A[5])
redis.call('ZADD', list, A[4], A[3])
redis.call('PEXPIRE', list, A[5])
for _, token in ipairs(redis.call('ZRANGE', list, 0, -tonumber(A[6]) - 1)) do
  redis.call('DEL', K .. 'token:' .. token)
  redis.call('ZREM', list, token)
end
return about(A[1])`,

  // id, token
  SignOut: `
if redis.call('GET', K .. 'token:' .. A[2]) ~= A[1] then return end
redis.call('DEL', K .. 'token:' .. A[2])
redis.call('ZREM', K .. 'tokens:' .. A[1], A[2])
if redis.call('HGET', K .. 'player:' .. A[1], 'token') == A[2] then redis.call('HDEL', K .. 'player:' .. A[1], 'token') end`,

  // id
  Forget: `forget(A[1])`,

  // nameId
  Remove: `
local id = redis.call('GET', K .. 'name:' .. A[1])
if id and id ~= 'removed' then forget(id) end
redis.call('SET', K .. 'name:' .. A[1], 'removed')
return id ~= 'removed' and id or nil`,

  // trip, player, wide, start, now, how long it may take
  Begin: `
local key = K .. 'trip:' .. A[1]
local t = redis.call('HMGET', key, 'seed', 'at', 'player', 'done')
if not t[1] or t[4] or (t[3] and t[3] ~= A[2]) then return nil end
if not t[3] then
  redis.call('HSET', key, 'player', A[2], 'wide', A[3], 'start', A[4], 'begun', A[5])
  redis.call('PEXPIRE', key, A[6])
end
return redis.call('HGETALL', key)`,

  // trip, releases, step, lives
  Hold: `
local key = K .. 'trip:' .. A[1]
if redis.call('EXISTS', key) == 0 then return end
local old = redis.call('HMGET', key, 'releases', 'step')
local further = tonumber(A[3]) - tonumber(old[2] or -1)
-- A longer list is a longer text.
if further > 0 or (further == 0 and #A[2] > #(old[1] or '')) then
  redis.call('HSET', key, 'releases', A[2], 'step', A[3], 'lives', A[4])
end`,

  // trip, player, score, planets, catches, grazes, leaps, value, shown, stars
  Finish: `
local key, player = K .. 'trip:' .. A[1], K .. 'player:' .. A[2]
if redis.call('HGET', key, 'player') ~= A[2] or redis.call('EXISTS', player) == 0 then return nil end
if redis.call('HSETNX', key, 'done', 1) == 0 then return nil end
redis.call('HSET', key, 'score', A[3])
redis.call('HDEL', key, 'releases')
redis.call('HINCRBY', player, 'trips', 1)
redis.call('HINCRBY', player, 'catches', A[5])
redis.call('HINCRBY', player, 'grazes', A[6])
redis.call('HINCRBY', player, 'leaps', A[7])
if A[10] ~= '0' and redis.call('HINCRBY', player, 'stars', A[10]) < 0 then redis.call('HSET', player, 'stars', 0) end
if tonumber(A[3]) > tonumber(redis.call('HGET', player, 'best')) then
  better(A[2], A[3], A[4], A[8], A[9])
end
return about(A[2])`,

  // trip, how long to remember it, player, score, planets, value, shown, stars. Ends a trip
  // that was flown on a signed ticket, once
  Land: `
local player = K .. 'player:' .. A[3]
local p = redis.call('HMGET', player, 'best', 'planets', 'stars')
if not p[1] then return nil end
if not redis.call('SET', K .. 'flown:' .. A[1], A[3] .. ' ' .. A[4], 'NX', 'PX', A[2]) then
  local who, score = string.match(redis.call('GET', K .. 'flown:' .. A[1]), '^(%S+) (%S+)')
  return cjson.encode({ flown = { player = who, score = tonumber(score) } })
end
local best, planets, stars = tonumber(p[1]), tonumber(p[2]), tonumber(p[3] or 0)
if tonumber(A[4]) > best then
  best, planets = tonumber(A[4]), tonumber(A[5])
  better(A[3], A[4], A[5], A[6], A[7])
end
if A[8] ~= '0' then
  stars = redis.call('HINCRBY', player, 'stars', A[8])
  if stars < 0 then
    stars = 0
    redis.call('HSET', player, 'stars', 0)
  end
end
return cjson.encode({ best = best, planets = planets, stars = stars })`,

  // player, who says so, why, now. Each player counts once for each name
  Report: `
if redis.call('EXISTS', K .. 'player:' .. A[1]) == 0 then return 0 end
redis.call('HSET', K .. 'reports:' .. A[1], A[2], A[3])
redis.call('ZADD', K .. 'reported', A[4], A[1])
return 1`,

  // now, changes, news, top, how long to keep the day
  Update: `
local now = tonumber(A[1])
local here, seats, playing, away = K .. 'here', K .. 'seats', K .. 'playing', K .. 'away'
local news, gone = {}, {}
for _, n in ipairs(cjson.decode(A[3])) do
  if n.kind ~= 'join' or not redis.call('ZSCORE', here, n.id) then news[#news + 1] = n end
end
for _, s in ipairs(cjson.decode(A[2])) do
  local old, owner, was = redis.call('HGET', seats, s.id), nil, nil
  if old then owner, was = string.match(old, '^(%S+) (%S+)') end
  local leaving = s.state == 'disconnected'
  local free = not old or was == 'disconnected'
  if s.state == 'playing' then free = free or s.fresh or was ~= 'playing' else free = free or (s.fresh and was ~= 'playing') end
  if redis.call('EXISTS', K .. 'player:' .. s.id) == 1 then
    local sat = owner == s.conn or (not leaving and free)
    if sat then
      redis.call('HSET', seats, s.id, s.conn .. ' ' .. s.state .. ' ' .. s.run)
      redis.call('ZADD', here, now + s.lease, s.id)
      redis.call(s.state == 'playing' and 'SADD' or 'SREM', playing, s.id)
      redis.call(leaving and 'SADD' or 'SREM', away, s.id)
    end
    local had = redis.call('ZSCORE', day, s.id)
    if (s.score > 0 and tonumber(s.value) > tonumber(had or 0)) or (not had and sat and not leaving) then
      redis.call('ZADD', day, s.value, s.id)
    end
  else
    gone[#gone + 1] = s.id
  end
end
for _, id in ipairs(redis.call('ZRANGEBYSCORE', here, '-inf', now)) do
  redis.call('ZREM', here, id)
  redis.call('HDEL', seats, id)
  redis.call('SREM', playing, id)
  redis.call('SREM', away, id)
  local score = redis.call('ZSCORE', day, id)
  if score and tonumber(score) < 1 then redis.call('ZREM', day, id) end
end
redis.call('PEXPIRE', day, A[5])
local top = {}
for _, id in ipairs(redis.call('ZREVRANGE', day, 0, A[4] * 2)) do
  local name = redis.call('HGET', K .. 'player:' .. id, 'name')
  if name and #top < tonumber(A[4]) then
    local seat = redis.call('HGET', seats, id)
    local state, run = 'gone', 0
    if seat then state, run = string.match(seat, '^%S+ (%S+) (%S+)') end
    top[#top + 1] = { id = id, name = name, score = math.floor(tonumber(redis.call('ZSCORE', day, id))), state = state, run = tonumber(run) }
  end
end
-- Later is always larger, even if the database has lost what it knew.
local v = math.max(tonumber(redis.call('GET', K .. 'v') or 0) + 1, now)
redis.call('SET', K .. 'v', string.format('%d', v))
return cjson.encode({
  v = v, day = ARGV[1], players = redis.call('ZCARD', day),
  here = redis.call('ZCARD', here) - redis.call('SCARD', away), playing = redis.call('SCARD', playing),
  top = top, news = news, gone = gone, boards = tonumber(redis.call('GET', K .. 'boards') or 0),
})`,

  // shown, when a player who is still remembered was last here
  Board: `
for _, id in ipairs(redis.call('ZRANGEBYSCORE', K .. 'seen', '-inf', '(' .. A[2])) do forget(id) end
return cjson.encode(listed(0, A[1] - 1))`,

  // after how many, how many
  Everybody: `
return cjson.encode({ players = listed(A[1], A[1] + A[2] - 1), total = redis.call('ZCARD', K .. 'ever') })`,

  // ids
  Ranks: `
local rows = {}
for i, id in ipairs(cjson.decode(A[1])) do
  local rank = redis.call('ZREVRANK', day, id)
  rows[i] = { rank = rank and rank + 1 or cjson.null, score = math.floor(tonumber(redis.call('ZSCORE', day, id) or 0)) }
end
return cjson.encode(rows)`,

  // key, seconds
  Count: `
local n = redis.call('INCR', K .. A[1])
if n == 1 then redis.call('EXPIRE', K .. A[1], A[2]) end
return n`,
};

const list = (value) => (Array.isArray(value) ? value : []); // Lua writes an empty list as {}
const parsed = (text) => (text ? JSON.parse(text) : null);
const person = (text) => counted(parsed(text));

function readTrip(fields) {
  const { seed, at, player, wide, start, begun, releases = "[]", lives = "[]", step = 0, done, score } = fields;
  return {
    seed: Number(seed),
    at: Number(at),
    player: player ?? null,
    wide: wide === "true",
    start: Number(start),
    begun: Number(begun ?? at),
    releases: JSON.parse(releases),
    lives: JSON.parse(lives),
    step: Number(step),
    done: Boolean(done),
    score: score === undefined ? null : Number(score),
  };
}

const pairs = (flat) => Object.fromEntries(flat.flatMap((key, i) => (i % 2 ? [] : [[key, flat[i + 1]]])));

export function createRedisStore({ redis, space = "orrery", now = Date.now }) {
  const K = `${space}:`;
  for (const [name, body] of Object.entries(SCRIPTS)) {
    redis.defineCommand(`orrery${name}`, { numberOfKeys: 1, lua: script(body) });
  }
  let salt = { day: "" };
  const call = (name, ...args) => redis[`orrery${name}`](K, dayOf(now()), ...args);

  return {
    about: async (id) => person(await call("About", id)),
    find: async (token) => person(await call("Find", token, KEEP, now())),
    who: async (token) => person(await call("Who", token, KEEP, now())),
    register: async ({ id, token, name, nameId }) => person(await call("Register", id, token, name, nameId, KEEP, now())),
    rename: async (id, name, nameId) => person(await call("Rename", id, name, nameId, KEEP)),
    // Keeps a scrambled PIN, and signs the player out everywhere but on this device.
    setPin: async (id, pin, token) => person(await call("Pin", id, pin, token)),
    // The scrambled PIN of whoever has this name, or null.
    async pinOf(nameId) {
      const id = await redis.get(`${K}name:${nameId}`);
      const pin = id && (await redis.hget(`${K}player:${id}`, "pin"));
      return pin ? { id, pin } : null;
    },
    signIn: async (id, pin, token) => person(await call("SignIn", id, pin, token, now(), KEEP, DEVICES)),
    signOut: async (id, token) => void (await call("SignOut", id, token)),
    // What a player has now, or null if the token isn't theirs any more.
    async check(token, id) {
      const [owner, [name, best, planets, stars, pin]] = await Promise.all([
        redis.get(`${K}token:${token}`),
        redis.hmget(`${K}player:${id}`, "name", "best", "planets", "stars", "pin"),
      ]);
      return owner === id && name ? counted({ name, best: Number(best), planets: Number(planets), stars: Number(stars), pin: Boolean(pin) }) : null;
    },
    // Wrong PINs are counted here, so that another server doesn't start again from none.
    tries: async (id, seconds) => call("Count", `limit:pin:${id}`, seconds),
    forgive: async (id) => void (await redis.del(`${K}limit:pin:${id}`)),
    // Every server is told, so that nobody stays signed in as a player who is gone.
    async forget(id) {
      await call("Forget", id);
      await this.publish({ gone: id });
    },
    async remove(nameId) {
      const id = await call("Remove", nameId);
      if (id) await this.publish({ gone: id });
      return Boolean(id);
    },
    removed: async (nameId) => (await redis.get(`${K}name:${nameId}`)) === "removed",
    // Somebody thinks that a name shouldn't be shown. Returns false if nobody has it now.
    report: async (id, by, why) => (await call("Report", id, by, why, now())) === 1,
    // All reported names that nobody has looked at, the latest first.
    async reports() {
      const ids = await redis.zrevrange(`${K}reported`, 0, -1);
      return Promise.all(
        ids.map(async (id) => {
          const [name, whys, at] = await Promise.all([redis.hget(`${K}player:${id}`, "name"), redis.hvals(`${K}reports:${id}`), redis.zscore(`${K}reported`, id)]);
          return { id, name, whys, at: Number(at) };
        }),
      );
    },
    // The name is fine.
    async settle(id) {
      await redis.multi().del(`${K}reports:${id}`).zrem(`${K}reported`, id).exec();
    },
    taken: async (names) => (await redis.mget(names.map((n) => `${K}name:${n}`))).map(Boolean),

    async openTrip({ id, seed, at }) {
      await redis.multi().hset(`${K}trip:${id}`, { seed, at }).pexpire(`${K}trip:${id}`, TRIP_LIFE).exec();
    },
    async trip(id) {
      const fields = await redis.hgetall(`${K}trip:${id}`);
      return fields.seed ? { id, ...readTrip(fields) } : null;
    },
    async begin(id, player, { wide, start }) {
      const flat = await call("Begin", id, player, String(wide), start, now(), TRIP_LIFE);
      return flat ? { id, ...readTrip(pairs(flat)) } : null;
    },
    hold: async (id, releases, step, lives = []) => void (await call("Hold", id, JSON.stringify(releases), step, JSON.stringify(lives))),
    async finish(id, player, { score, planets, catches, grazes, leaps, stars = 0 }) {
      return parsed(await call("Finish", id, player, score, planets, catches, grazes, leaps, String(rankEver(score, now())), SHOWN, String(stars)));
    },
    // Ends a trip that was flown on a signed ticket, once. Returns what the player has now,
    // or { flown } with who ended it and the score if that happened before, or null for nobody.
    async land(id, player, { score, planets, stars = 0 }, life = TICKET_LIFE) {
      return person(await call("Land", id, Math.max(1, Math.ceil(life)), player, score, planets, String(rankEver(score, now())), SHOWN, String(stars)));
    },
    stars: async (id) => Number(await redis.hget(`${K}player:${id}`, "stars")),
    // What tickets are signed with, the same for every server.
    async key() {
      const made = randomBytes(32).toString("base64url");
      return (await redis.get(`${K}key`)) ?? ((await redis.set(`${K}key`, made, "NX")) ? made : redis.get(`${K}key`));
    },
    // Goes up whenever the board may have changed.
    changes: async () => Number(await redis.get(`${K}boards`)),
    async drop(id) {
      if (await redis.exists(`${K}trip:${id}`)) await redis.hset(`${K}trip:${id}`, "done", 1);
    },

    async update(changes = [], news = []) {
      const time = now();
      const seats = changes.map((s) => ({ ...s, value: String(rankToday(s.score, s.at ?? time)) }));
      const seen = JSON.parse(await call("Update", time, JSON.stringify(seats), JSON.stringify(news), TOP, 2 * DAY));
      return { ...NOBODY, ...seen, top: list(seen.top), news: list(seen.news), gone: list(seen.gone) };
    },
    ranks: async (ids) => list(JSON.parse(await call("Ranks", JSON.stringify(ids)))),
    board: async () => list(JSON.parse(await call("Board", SHOWN, now() - KEEP))).map(counted),
    // A piece of the list of everybody who ever scored, from the one after `from` on.
    async everybody(from) {
      const { total, players } = JSON.parse(await call("Everybody", from, PIECE));
      return { total, players: list(players).map(counted) };
    },
    // Where a player stands on that list, or null.
    async place(id) {
      const ahead = await redis.zrevrank(`${K}ever`, id);
      return ahead === null ? null : ahead + 1;
    },
    // A new one every day, the same for every server.
    async salt() {
      const day = dayOf(now());
      if (salt.day !== day) {
        await redis.set(`${K}salt:${day}`, randomBytes(16).toString("hex"), "PX", DAY, "NX");
        salt = { day, value: await redis.get(`${K}salt:${day}`) };
      }
      return salt.value;
    },
    tooMany: async (what, who, most, seconds) => (await call("Count", `limit:${what}:${who}`, seconds)) > most,

    // What everybody should see, or { gone } when a player was forgotten.
    publish(message) {
      return redis.publish(`${K}live`, JSON.stringify(message));
    },

    // Listening needs a connection of its own. Returns what to call to stop.
    async subscribe(hear, lost = () => {}) {
      const ear = redis.duplicate({ enableOfflineQueue: true });
      ear.on("message", (_, text) => hear(JSON.parse(text)));
      ear.on("error", lost);
      ear.on("close", lost);
      await ear.subscribe(`${K}live`);
      return () => {
        // The connection takes a moment to close, and more could still come in.
        ear.removeAllListeners("message");
        ear.disconnect();
      };
    },

    close: async () => void redis.disconnect(),
  };
}
