// The same checks for both stores. The Redis ones run when REDIS_URL is set, as it
// is in CI.
import assert from "node:assert/strict";
import { after, describe, test } from "node:test";
import { createMemoryStore } from "../server/memory.js";
import { createRedisStore } from "../server/redis.js";
import { DAY, KEEP, counted } from "../server/rules.js";
import { MOST } from "../src/figures.js";

const flight = (score, more = {}) => ({ score, planets: 5, catches: 4, grazes: 1, leaps: 0, ...more });
const { REDIS_URL } = process.env;

const makers = { memory: (now) => createMemoryStore({ now }) };
if (REDIS_URL) {
  const { Redis } = await import("ioredis");
  const redis = new Redis(REDIS_URL);
  let n = 0;
  makers.redis = (now) => createRedisStore({ redis, now, space: `test-${process.pid}-${Date.now()}-${n++}` });
  after(() => redis.disconnect());
}

for (const [kind, make] of Object.entries(makers)) {
  describe(`players kept in ${kind}`, () => {
    const setUp = async (...names) => {
      const clock = { time: Date.UTC(2026, 5, 1, 12) };
      const store = make(() => clock.time);
      for (const name of names) await store.register({ id: `id-${name}`, token: `secret-${name}`, name, nameId: name.toLowerCase() });
      const sit = (name, more = {}) => ({ id: `id-${name}`, conn: `c-${name}`, state: "joined", run: 0, score: 0, lease: 40_000, fresh: false, ...more });
      return { clock, store, sit };
    };
    const names = (snapshot) => snapshot.top.map((p) => p.name);

    test("a name has one owner, whatever its capitals", async () => {
      const { store } = await setUp("Asha");
      assert.equal(await store.register({ id: "x", token: "y", name: "ASHA", nameId: "asha" }), null);
      assert.equal((await store.find("secret-Asha")).name, "Asha");
      assert.equal(await store.find("y"), null);
      assert.deepEqual(await store.taken(["asha", "ravi"]), [true, false]);
    });

    test("two people asking for a name at once can't both have it", async () => {
      const { store } = await setUp();
      const all = await Promise.all(Array.from({ length: 20 }, (_, i) => store.register({ id: `p${i}`, token: `t${i}`, name: "Asha", nameId: "asha" })));
      assert.equal(all.filter(Boolean).length, 1);
    });

    test("a new name frees the old one, and keeps the player", async () => {
      const { store } = await setUp("Asha", "Ravi");
      assert.equal(await store.rename("id-Asha", "Ravi", "ravi"), null);
      assert.equal((await store.rename("id-Asha", "Meera", "meera")).id, "id-Asha");
      assert.equal((await store.rename("id-Asha", "MEERA", "meera")).name, "MEERA");
      assert.deepEqual(await store.taken(["asha", "meera"]), [false, true]);
    });

    test("the best five are shown, and whoever got to a score first stays ahead", async () => {
      const everybody = ["Ada", "Bo", "Cy", "Di", "Ed", "Flo", "Gus"];
      const { clock, store, sit } = await setUp(...everybody);
      const points = [5, 9, 9, 2, 14, 7, 9];
      for (const [i, name] of everybody.entries()) {
        clock.time += 1000;
        await store.update([sit(name, { score: points[i], state: "playing", run: points[i] })]);
      }
      const seen = await store.update();
      assert.deepEqual(names(seen), ["Ed", "Bo", "Cy", "Gus", "Flo"]);
      assert.deepEqual([seen.players, seen.here, seen.playing], [7, 7, 7]);
      assert.deepEqual(await store.ranks(["id-Di", "id-Ed", "nobody"]), [
        { rank: 7, score: 2 },
        { rank: 1, score: 14 },
        { rank: null, score: 0 },
      ]);
      // A tie from further down goes behind the ones who were there first.
      const tied = await store.update([sit("Di", { score: 9, state: "playing" })]);
      assert.deepEqual(names(tied), ["Ed", "Bo", "Cy", "Gus", "Di"]);
    });

    test("a score never goes down, and many at once are all kept", async () => {
      const { store, sit } = await setUp("Asha", "Ravi");
      await Promise.all([3, 12, 7, 11, 1].map((score) => store.update([sit("Asha", { score })])));
      await store.update([sit("Asha", { score: 4 }), sit("Ravi", { score: 5 })]);
      const { top } = await store.update();
      assert.deepEqual(top.map((p) => p.score), [12, 5]);
    });

    test("someone who joins is there at nothing, and gone soon after they leave", async () => {
      const { clock, store, sit } = await setUp("Asha", "Ravi");
      await store.update([sit("Asha"), sit("Ravi", { score: 6 })]);
      const left = await store.update([sit("Asha", { state: "disconnected" }), sit("Ravi", { state: "disconnected" })]);
      assert.deepEqual([left.here, left.players], [0, 2]);
      assert.equal(left.top[0].state, "disconnected");
      clock.time += 41_000;
      const after = await store.update();
      assert.deepEqual(after.top.map((p) => [p.name, p.score, p.state]), [["Ravi", 6, "gone"]]);
    });

    test("a player who comes back in time keeps their place", async () => {
      const { clock, store, sit } = await setUp("Asha");
      await store.update([sit("Asha", { score: 6, state: "playing" })]);
      await store.update([sit("Asha", { state: "disconnected" })]);
      clock.time += 20_000;
      const back = await store.update([sit("Asha", { conn: "new", fresh: true })], [{ kind: "join", id: "id-Asha", name: "Asha" }]);
      assert.deepEqual([back.here, back.players, back.top[0].score, back.news.length], [1, 1, 6, 0]);
      // The old connection closing late changes nothing.
      const late = await store.update([sit("Asha", { state: "disconnected" })]);
      assert.equal(late.here, 1);
    });

    test("two tabs are one player, and the one that is playing speaks for both", async () => {
      const { store, sit } = await setUp("Asha");
      await store.update([sit("Asha", { conn: "one", state: "playing", fresh: true })]);
      const opened = await store.update([sit("Asha", { conn: "two", fresh: true })]);
      assert.equal(opened.playing, 1);
      await store.update([sit("Asha", { conn: "one", state: "playing", run: 3 })]);
      const seen = await store.update([sit("Asha", { conn: "two", state: "idle" })]);
      assert.deepEqual([seen.here, seen.playing, seen.top.length, seen.top[0].run], [1, 1, 1, 3]);
      // A game begun in the other tab, or after the first line was lost, takes over.
      const moved = await store.update([sit("Asha", { conn: "two", state: "playing", run: 1, fresh: true })]);
      assert.equal(moved.top[0].run, 1);
      assert.equal((await store.update([sit("Asha", { conn: "one", state: "disconnected" })])).playing, 1);
    });

    test("a day starts empty", async () => {
      const { clock, store, sit } = await setUp("Asha");
      await store.update([sit("Asha", { score: 9 })]);
      clock.time += DAY;
      assert.deepEqual((await store.update()).top, []);
    });

    test("a trip counts once, and only for the player who began it", async () => {
      const { store } = await setUp("Asha", "Ravi");
      await store.openTrip({ id: "t", seed: 7, at: 1000 });
      assert.deepEqual([(await store.trip("t")).seed, (await store.trip("t")).player], [7, null]);
      assert.equal(await store.finish("t", "id-Asha", flight(9)), null); // never begun
      const begun = await store.begin("t", "id-Asha", { wide: true, start: 12 });
      assert.deepEqual([begun.seed, begun.at, begun.wide, begun.start], [7, 1000, true, 12]);
      assert.equal(await store.begin("t", "id-Ravi", { wide: true, start: 0 }), null);
      // Beginning again can't change how it began.
      assert.equal((await store.begin("t", "id-Asha", { wide: false, start: 99 })).start, 12);
      assert.equal(await store.finish("t", "id-Ravi", flight(9)), null);
      const ends = await Promise.all([1, 2, 3].map(() => store.finish("t", "id-Asha", flight(9))));
      assert.equal(ends.filter(Boolean).length, 1);
      const me = await store.find("secret-Asha");
      assert.deepEqual([me.trips, me.best, me.catches, me.grazes, me.rank], [1, 9, 4, 1, 1]);
      const over = await store.trip("t");
      assert.deepEqual([over.done, over.score, over.player], [true, 9, "id-Asha"]);
      assert.equal(await store.begin("t", "id-Asha", { wide: true, start: 12 }), null);
      assert.equal(await store.trip("nothing"), null);
    });

    test("a trip on a signed ticket lands once, and brings its score and its stars with it", async () => {
      const { store } = await setUp("Asha", "Ravi");
      const land = (id, who, score, stars = 0) => store.land(id, who, { score, planets: score, stars });
      assert.deepEqual(await land("t1", "id-Asha", 9, 1), { best: 9, planets: 9, stars: 1 });
      const again = await Promise.all([land("t1", "id-Asha", 30, 1), land("t1", "id-Ravi", 40, 1)]);
      assert.deepEqual(again, Array(2).fill({ flown: { player: "id-Asha", score: 9 } }));
      assert.deepEqual(await land("t2", "id-Asha", 4, -1), { best: 9, planets: 9, stars: 0 });
      assert.deepEqual(await land("t3", "id-Asha", 0, -1), { best: 9, planets: 9, stars: 0 }); // never below none
      assert.equal(await land("t4", "nobody", 50), null);
      assert.deepEqual((await store.everybody(0)).players.map((p) => [p.name, p.score]), [["Asha", 9]]);
      const { name, best, stars, pin } = await store.who("secret-Asha");
      assert.deepEqual([name, best, stars, pin], ["Asha", 9, 0, false]);
      assert.equal(await store.who("nothing"), null);
      const has = { name: "Asha", best: 9, planets: 9, stars: 0, pin: false };
      assert.deepEqual([await store.check("secret-Asha", "id-Asha"), await store.check("secret-Asha", "id-Ravi")], [has, null]);
      assert.equal(await store.key(), await store.key());
    });

    test("a trip remembers when it began and how far it got", async () => {
      const { clock, store } = await setUp("Asha");
      await store.openTrip({ id: "t", seed: 7, at: clock.time });
      const began = (clock.time += 5000);
      const begin = () => store.begin("t", "id-Asha", { wide: true, start: -1 });
      assert.deepEqual((({ begun, releases, step }) => [begun, releases, step])(await begin()), [began, [], 0]);
      await store.hold("t", [120, 240], 300);
      await store.hold("t", [120], 200); // late news from an older connection
      await store.hold("nothing", [1], 2);
      clock.time += 5000;
      assert.deepEqual((({ begun, releases, step }) => [begun, releases, step])(await begin()), [began, [120, 240], 300]);
      assert.equal(await store.trip("nothing"), null);
    });

    test("a trip keeps the last release, even one as the connection ended", async () => {
      const { clock, store } = await setUp("Asha");
      await store.openTrip({ id: "t", seed: 7, at: clock.time });
      await store.begin("t", "id-Asha", { wide: true, start: -1 });
      await store.hold("t", [120, 240], 300);
      await store.hold("t", [120, 240, 299], 300);
      await store.hold("t", [120, 240], 300);
      assert.deepEqual((await store.trip("t")).releases, [120, 240, 299]);
    });

    test("a player keeps the earlier of two times for the same score", async () => {
      const { clock, store, sit } = await setUp("Asha", "Ravi");
      const at = clock.time - 1000;
      await store.update([sit("Asha", { score: 8, at: at + 900 }), sit("Ravi", { score: 8, at: at + 500 })]);
      const { top } = await store.update([sit("Asha", { score: 8, at, conn: "older" })]); // heard late
      assert.deepEqual(top.map((p) => p.name), ["Asha", "Ravi"]);
    });

    test("two who reach a score in the same moment stay in the order they got there", async () => {
      const { clock, store, sit } = await setUp("Asha", "Ravi");
      const at = clock.time - 300;
      for (const [first, second] of [["Asha", "Ravi"], ["Ravi", "Asha"]]) {
        clock.time += DAY;
        const { top } = await store.update([sit(second, { score: 8, at: at + 100 }), sit(first, { score: 8, at })]);
        assert.deepEqual(top.map((p) => p.name), [first, second]);
      }
    });

    test("what is seen later is always newer, even if the count is lost", async () => {
      const { clock, store } = await setUp();
      const { v } = await store.update();
      assert.ok((await store.update()).v > v);
      assert.ok(v >= clock.time);
    });

    test("players who stay away for a year leave the all-time board", async () => {
      const { clock, store } = await setUp("Asha", "Ravi");
      for (const name of ["Asha", "Ravi"]) {
        await store.openTrip({ id: name, seed: 1, at: 0 });
        await store.begin(name, `id-${name}`, { wide: true, start: -1 });
        await store.finish(name, `id-${name}`, flight(name === "Asha" ? 20 : 9));
      }
      clock.time += KEEP - 1000;
      await store.find("secret-Ravi");
      clock.time += 2000;
      await store.update();
      assert.deepEqual((await store.board()).map((p) => p.name), ["Ravi"]);
      assert.equal((await store.find("secret-Ravi")).rank, 1);
      assert.deepEqual(await store.taken(["asha"]), [false]);
    });

    test("the all-time board keeps each player's best trip", async () => {
      const { clock, store } = await setUp("Asha", "Ravi", "Zero");
      const fly = async (name, result) => {
        const id = `${name}-${clock.time++}`;
        await store.openTrip({ id, seed: 1, at: 0 });
        await store.begin(id, `id-${name}`, { wide: true, start: -1 });
        return store.finish(id, `id-${name}`, result);
      };
      await fly("Asha", flight(9, { planets: 8 }));
      await fly("Ravi", flight(20, { planets: 15 }));
      await fly("Zero", flight(0));
      const me = await fly("Asha", flight(4, { planets: 3 }));
      assert.deepEqual([me.best, me.trips, me.rank], [9, 2, 2]);
      assert.deepEqual((await store.board()).map((p) => [p.name, p.score, p.planets]), [["Ravi", 20, 15], ["Asha", 9, 8]]);
      assert.deepEqual(await store.everybody(0), { total: 2, players: await store.board() });
      assert.deepEqual(await store.everybody(50), { total: 2, players: [] });
      assert.deepEqual([await store.place("id-Ravi"), await store.place("id-Asha"), await store.place("id-Zero")], [1, 2, null]);
    });

    test("the whole list comes in pieces, and shows what has changed since", async () => {
      const everyone = Array.from({ length: 63 }, (_, i) => `P${i}`);
      const { store } = await setUp(...everyone, "New");
      for (const [i, name] of everyone.entries()) await store.land(name, `id-${name}`, { score: 100 - i, planets: 9 });
      const [first, second] = [await store.everybody(0), await store.everybody(50)];
      assert.deepEqual([first.total, first.players.length, second.total, second.players.length], [63, 50, 63, 13]);
      assert.deepEqual([...first.players, ...second.players].map((p) => p.name), everyone);
      assert.deepEqual(second.players[0], { id: "id-P50", name: "P50", score: 50, planets: 9 });
      assert.deepEqual(await store.everybody(0), first); // the same when it is read again

      await store.rename("id-P1", "Meera", "meera");
      await store.land("again", "id-P60", { score: 500, planets: 60 });
      await store.land("new", "id-New", { score: 1, planets: 2 });
      await store.forget("id-P2");
      const now = await store.everybody(0);
      assert.deepEqual(now.players.slice(0, 4).map((p) => [p.name, p.score, p.planets]), [["P60", 500, 60], ["P0", 100, 9], ["Meera", 99, 9], ["P3", 97, 9]]);
      assert.deepEqual((await store.board())[0].name, "P60");
      assert.equal(now.total, 63);
      assert.equal(await store.place("id-New"), 63);
      assert.equal(await store.place("id-P2"), null);
    });

    test("a forgotten player leaves nothing behind", async () => {
      const { store, sit } = await setUp("Asha");
      await store.openTrip({ id: "t", seed: 1, at: 0 });
      await store.begin("t", "id-Asha", { wide: true, start: -1 });
      await store.finish("t", "id-Asha", flight(9));
      await store.update([sit("Asha", { score: 9 })]);
      await store.forget("id-Asha");
      const seen = await store.update([sit("Asha", { score: 9 })]); // a last word from their connection
      assert.deepEqual([seen.top, seen.here, await store.board(), await store.find("secret-Asha")], [[], 0, [], null]);
      assert.deepEqual(seen.gone, ["id-Asha"]); // for a server that missed the news
      assert.equal(await store.about("id-Asha"), null);
      assert.deepEqual(await store.taken(["asha"]), [false]);
    });

    test("a removed name can't be used again", async () => {
      const { store } = await setUp("Asha");
      assert.equal(await store.remove("asha"), true);
      assert.equal(await store.find("secret-Asha"), null);
      assert.equal(await store.register({ id: "x", token: "y", name: "Asha", nameId: "asha" }), null);
      assert.equal(await store.remove("asha"), false);
    });

    test("a reported name waits for somebody to look at it", async () => {
      const { clock, store } = await setUp("Asha", "Ravi", "Leela");
      assert.deepEqual(await store.reports(), []);
      assert.equal(await store.report("id-Asha", "id-Ravi", "rude"), true);
      await store.report("id-Asha", "id-Ravi", "private"); // the same player counts once
      await store.report("id-Asha", "id-Leela", "rude");
      clock.time += 1000;
      await store.report("id-Ravi", "id-Leela", "unfair");
      assert.equal(await store.report("nobody", "id-Ravi", "rude"), false);
      const [first, second] = await store.reports();
      assert.deepEqual([first, second.name, second.whys.sort()], [{ id: "id-Ravi", name: "Ravi", whys: ["unfair"], at: clock.time }, "Asha", ["private", "rude"]]);
      await store.settle("id-Ravi");
      assert.deepEqual([await store.removed("asha"), await store.remove("asha"), await store.removed("asha")], [false, true, true]);
      assert.deepEqual(await store.reports(), []);
    });

    test("nobody can take a name while it is being removed", async () => {
      const { store } = await setUp("Asha");
      const removed = store.remove("asha");
      const taken = store.register({ id: "x", token: "y", name: "Asha", nameId: "asha" });
      assert.deepEqual([await removed, await taken], [true, null]);
    });

    test("too much of anything is noticed", async () => {
      const { store } = await setUp();
      const all = [];
      for (let i = 0; i < 5; i++) all.push(await store.tooMany("join", "somewhere", 3, 60));
      assert.deepEqual(all, [false, false, false, true, true]);
      assert.equal(await store.tooMany("join", "elsewhere", 3, 60), false);
      assert.equal(await store.salt(), await store.salt());
    });

    test("everybody is told when a player is forgotten or a name is removed", async () => {
      const { store } = await setUp("Asha", "Ravi");
      const heard = [];
      const stop = await store.subscribe((said) => heard.push(said));
      await store.forget("id-Asha");
      await store.remove("ravi");
      await store.remove("nobody");
      await new Promise((done) => setTimeout(done, 60));
      await stop();
      assert.deepEqual(heard, [{ gone: "id-Asha" }, { gone: "id-Ravi" }]);
    });

    test("whoever is listening hears what is published", async () => {
      const { store } = await setUp();
      const heard = [];
      const stop = await store.subscribe((snapshot) => heard.push(snapshot.v));
      await store.publish({ v: 1 });
      await new Promise((done) => setTimeout(done, 60));
      await stop();
      await store.publish({ v: 2 });
      await new Promise((done) => setTimeout(done, 60));
      assert.deepEqual(heard, [1]);
    });
  });
}

test("a player who stays away for a year is forgotten", async () => {
  let time = Date.UTC(2026, 0, 1);
  const store = createMemoryStore({ now: () => time });
  await store.register({ id: "a", token: "t", name: "Asha", nameId: "asha" });
  time += KEEP + 1;
  await store.update();
  assert.equal(await store.find("t"), null);
});

test("best trips that were saved with too few planets get their number from the score", () => {
  assert.equal(counted({ score: 68, planets: 25 }).planets, 59);
  assert.equal(counted({ best: 36, planets: 25 }).planets, 32);
  assert.equal(counted({ score: 400, planets: 25 }).planets, MOST);
  for (const right of [{ score: 30, planets: 25 }, { score: 43, planets: 41 }, { best: 0, planets: 0 }, null]) assert.equal(counted(right), right);
});
