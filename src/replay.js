// Flies a finished run again from what the player did, to find out what it scored
// and how they flew. The scoreboard's server uses this too, so a score only
// counts if somebody really flew it.

import { STEP, createGame, release, shouldRelease, step, takeOver } from "./engine.js";
import { MOST } from "./figures.js";

const TAU = Math.PI * 2;
const HOUR = 60 * 60 * 120; // in steps
const MOST_RELEASES = 3000;

export const headingOf = (wide) => (wide ? 0 : -Math.PI / 2);

// A run is { seed, wide, start, releases }. `start` is the step at which the
// player took the comet over from the demo, or -1 for a game that began afresh.
// `releases` are the steps at which they let go.
export function isRun(run) {
  const count = (n) => Number.isInteger(n) && n >= 0 && n < HOUR;
  if (!run || typeof run !== "object") return false;
  const { seed, wide, start, releases } = run;
  if (!Number.isInteger(seed) || seed < 0 || seed >= 2 ** 31) return false;
  if (typeof wide !== "boolean" || !(start === -1 || count(start))) return false;
  if (!Array.isArray(releases) || releases.length > MOST_RELEASES) return false;
  return releases.every((n, i) => count(n) && n >= start && (!i || n > releases[i - 1]));
}

// Returns null if the run could not have happened.
export function replay(run) {
  if (!isRun(run)) return null;
  const { seed, wide, start, releases } = run;
  const game = createGame({ seed, heading: headingOf(wide), demo: start >= 0 });
  const waits = []; // turns flown before each release, not counting the first ring
  let leaps = 0;
  let next = 0;
  let slipped = false;

  for (let now = 0; now < HOUR; now++) {
    if (now === start) takeOver(game);
    if (now === releases[next]) {
      const turns = game.swept / TAU;
      const first = game.at <= game.from;
      if (!release(game)) return null;
      if (!first) waits.push(turns);
      slipped = false;
      next++;
    } else if (now < start && shouldRelease(game)) release(game);

    // The first ring lasts for ever, so a player who never lets go never finishes.
    if (now >= start && next === releases.length && game.phase === "orbit" && game.at <= game.from) return null;

    for (const event of step(game, STEP)) {
      if (event.type === "slip") slipped = true;
      if (event.type === "catch" && event.points && event.skipped) leaps++;
      if (event.type !== "lost") continue;
      if (now < start || next < releases.length) return null;
      return {
        score: game.score,
        planets: Math.min(MOST, Math.max(1, game.at - game.from + 1)),
        catches: game.catches,
        grazes: game.grazes,
        leaps,
        slipped,
        wait: waits.length ? waits.reduce((a, b) => a + b) / waits.length : 0,
      };
    }
  }
  return null;
}
