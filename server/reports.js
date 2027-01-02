// The names that players have reported, for a person to look at. There is no web address that
// does this: it needs the database's own address.
//
//   REDIS_URL=... npm run reports                       shows them
//   REDIS_URL=... npm run reports -- fine "The name"    the name can stay
//   REDIS_URL=... npm run remove-name -- "The name"     it goes, and nobody can use it again

import { Redis } from "ioredis";
import { nameId } from "../src/names.js";
import { createRedisStore } from "./redis.js";

const WORDS = { rude: "rude or hateful", private: "private details", unfair: "a score that can't be right" };
const [what, name] = process.argv.slice(2);
if (!process.env.REDIS_URL || (what && (what !== "fine" || !name))) {
  console.error('Use: REDIS_URL=... npm run reports, or REDIS_URL=... npm run reports -- fine "The name"');
  process.exit(1);
}
const store = createRedisStore({ redis: new Redis(process.env.REDIS_URL), space: process.env.SPACE || undefined });
const all = await store.reports();
if (what) {
  const found = all.find((player) => nameId(player.name ?? "") === nameId(name));
  if (found) await store.settle(found.id);
  console.log(found ? `${found.name} can stay.` : `Nobody has reported ${name}.`);
} else {
  for (const { name, whys, at } of all) {
    const why = Object.entries(WORDS).map(([key, word]) => [whys.filter((w) => w === key).length, word]).filter(([n]) => n);
    console.log(`${JSON.stringify(name)}: ${why.map(([n, word]) => `${word} (${n})`).join(", ")}. Last on ${new Date(at).toLocaleString("en-GB")}`);
  }
  if (!all.length) console.log("Nobody has reported a name.");
}
await store.close();
