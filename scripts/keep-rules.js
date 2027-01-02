// Keeps the rules of flight as they are now, so that the server can go on checking trips of
// apps that don't have the next ones yet. Run it before the rules change:
//
//   npm run keep-rules
//
// Then change the rules, count VERSION up in server/versions.js, in src/live.js and in any app
// that flies by them, and add the old ones to RULES as this says. Two versions are
// enough, so the folder of the one before can go.

import { cpSync, existsSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { VERSION } from "../server/versions.js";

const FILES = ["engine", "figures", "maths", "replay", "stars"];
const to = fileURLToPath(new URL(`../server/past/${VERSION}/`, import.meta.url));
if (existsSync(to)) {
  console.error(`server/past/${VERSION} is there already. Has VERSION been counted up too early?`);
  process.exit(1);
}
mkdirSync(to, { recursive: true });
for (const file of FILES) cpSync(fileURLToPath(new URL(`../src/${file}.js`, import.meta.url)), `${to}${file}.js`);
console.log(`The rules of version ${VERSION} are in server/past/${VERSION}. In server/versions.js:

  import * as replay${VERSION} from "./past/${VERSION}/replay.js";
  import * as stars${VERSION} from "./past/${VERSION}/stars.js";
  ... RULES = { [VERSION]: ..., ${VERSION}: { ...replay${VERSION}, ...stars${VERSION} } };`);
