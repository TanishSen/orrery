// The rules of flight this server can check. A phone gets a new app days after the website
// has the new game, so the rules before the newest ones go on counting for a while. They are
// kept word for word in server/past, which `npm run keep-rules` does before they change.

import * as replay from "../src/replay.js";
import * as stars from "../src/stars.js";

export const VERSION = 3; // goes up when the rules of flight change. src/live.js has the same

export const RULES = { [VERSION]: { ...replay, ...stars } };
