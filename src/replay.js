// Flies a trip again from what the player did, to find out what it scored and how
// they flew. The server uses this while the trip is still going on, so a score only
// counts if somebody really flew it.

import { STEP, carryOn, createGame, release, shouldRelease, step, takeOver } from "./engine.js";
import { MOST } from "./figures.js";
import { MOST_LIVES, earned } from "./stars.js";

const TAU = Math.PI * 2;
export const HOUR = 60 * 60 * 120; // in steps
export const MOST_RELEASES = 3000;

export const headingOf = (wide) => (wide ? 0 : -Math.PI / 2);

const count = (n) => Number.isInteger(n) && n >= 0 && n < HOUR;

// Whether a trip can begin like this. `start` is the step at which the player took
// the comet over from the demo, or -1 for a game that began afresh.
export function isStart({ seed, wide, start }) {
  if (!Number.isInteger(seed) || seed < 0 || seed >= 2 ** 31) return false;
  return typeof wide === "boolean" && (start === -1 || count(start));
}

// The steps at which a lost comet carried on. Most trips have none.
export const isLives = (lives) => Array.isArray(lives) && lives.length <= MOST_LIVES && lives.every((n) => count(n) && n > 0);

// A run is { seed, wide, start, releases, lives }. `releases` are the steps at which
// the player let go.
export function isRun(run) {
  if (!run || typeof run !== "object" || !isStart(run)) return false;
  const { start, releases, lives = [] } = run;
  if (!isLives(lives)) return false;
  if (!Array.isArray(releases) || releases.length > MOST_RELEASES) return false;
  return releases.every((n, i) => count(n) && n >= start && (!i || n > releases[i - 1]));
}

// A trip that is flown again bit by bit, as news of it comes in.
export class Trip {
  constructor({ seed, wide, start }) {
    this.game = createGame({ seed, heading: headingOf(wide), demo: start >= 0 });
    this.start = start;
    this.now = 0; // steps flown so far
    this.releases = [];
    this.next = 0; // the first release that hasn't been flown yet
    this.lives = []; // when it carries on after the comet is lost
    this.lived = 0; // how many of those are behind us
    this.may = () => true; // whether there is a star for the next one
    this.waits = []; // turns flown before each release, not counting the first ring
    this.leaps = 0;
    this.slipped = false;
    this.result = null; // how it went, once the comet is lost
  }

  // Flies on until `until` steps have gone by, or the comet is lost. Returns false
  // if the trip could not have happened.
  fly(until) {
    while (this.now < until && !this.result) if (!this.move()) return false;
    return this.next === this.releases.length || !this.result;
  }

  // Goes on after the comet was lost, if that was to happen just now.
  revive() {
    if (this.lives[this.lived] !== this.now || !this.may() || !carryOn(this.game)) return false;
    this.lived++;
    this.slipped = false;
    this.result = null;
    return true;
  }

  move() {
    const { game, now, start } = this;
    if (now === start) takeOver(game);
    if (now === this.releases[this.next]) {
      const turns = game.swept / TAU;
      const first = game.at <= game.from;
      if (!release(game)) return false;
      if (!first) this.waits.push(turns);
      this.slipped = false;
      this.next++;
    } else if (now < start && shouldRelease(game)) release(game);

    for (const event of step(game, STEP)) {
      if (event.type === "slip") this.slipped = true;
      if (event.type === "catch" && event.points && event.skipped) this.leaps++;
      if (event.type !== "lost") continue;
      if (now < start) return false;
      this.result = this.summary();
    }
    this.now++;
    if (this.result) this.revive();
    return true;
  }

  // The first ring lasts for ever, so a player who never lets go never finishes.
  get stuck() {
    const { game } = this;
    return this.now > this.start && this.next === this.releases.length && game.phase === "orbit" && game.at <= game.from;
  }

  summary() {
    const { game, waits } = this;
    return {
      score: game.score,
      planets: Math.min(MOST, Math.max(1, game.at - game.from + 1)),
      catches: game.catches,
      grazes: game.grazes,
      leaps: this.leaps,
      stars: earned(game.score, game.seed) - this.lived, // that it brought, or cost
      slipped: this.slipped,
      wait: waits.length ? waits.reduce((a, b) => a + b) / waits.length : 0,
    };
  }
}

// Flies a finished run all at once. Returns null if it could not have happened.
export function replay(run) {
  if (!isRun(run)) return null;
  const trip = new Trip(run);
  trip.releases = run.releases;
  trip.lives = run.lives ?? [];
  while (trip.now < HOUR && !trip.stuck) {
    if (!trip.move()) return null;
    if (trip.result) return trip.next === run.releases.length ? trip.result : null;
  }
  return null;
}
