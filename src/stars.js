// Life stars. A trip earns them by its score, and one of them lets a lost comet carry
// on from the last planet that caught it. The server counts them.

import { random } from "./engine.js";

export const EVERY = 30; // points for each star
export const MOST_LIVES = 1; // carry-ons in one trip
const [LOW, HIGH] = [26, 34]; // the first star comes somewhere in here

// The score that brings star number `n`. The first one is different in every trip, so
// nobody can play for it alone, and the seed decides where, so the server knows too.
export const mark = (n, seed) => (n === 1 ? LOW + Math.floor(random(seed ^ 0x5742a7)() * (HIGH - LOW + 1)) : n * EVERY);

export function earned(score, seed) {
  let n = 0;
  while (mark(n + 1, seed) <= score) n++;
  return n;
}

// The planet that brings the next star if it is caught, by its number.
export function starPlanet({ score, seed, at, from, planets }) {
  const next = mark(earned(score, seed) + 1, seed);
  const i = Math.max(at, from) + next - score;
  return i < planets.length ? i : -1;
}

export const starsOf = (n) => `${n.toLocaleString("en")} life star${n === 1 ? "" : "s"}`;
