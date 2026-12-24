// Takes a name off the boards for good, so that nobody can use it again. There is no
// web address that does this: it needs the database's own address.
//
//   REDIS_URL=... npm run remove-name -- "The name"

import { Redis } from "ioredis";
import { nameId } from "../src/names.js";
import { createRedisStore } from "./redis.js";

const name = process.argv[2];
if (!name || !process.env.REDIS_URL) {
  console.error('Use: REDIS_URL=... npm run remove-name -- "The name"');
  process.exit(1);
}
const store = createRedisStore({ redis: new Redis(process.env.REDIS_URL), space: process.env.SPACE || undefined });
const had = await store.remove(nameId(name));
console.log(had ? `${name} is gone, and the name can't be used again.` : `Nobody was called ${name}. The name can't be used now.`);
await store.close();
