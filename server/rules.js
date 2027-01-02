// What both stores and the live server agree on.

import { MOST } from "../src/figures.js";

export const TOP = 5; // players in the small live panel
export const SHOWN = 10; // players on the all-time board
export const PIECE = 50; // players in one piece of the whole list
export const DAY = 24 * 60 * 60 * 1000;
export const KEEP = 365 * DAY; // a player who stays away this long is forgotten
export const DEVICES = 10; // that a player can sign in on with a PIN, besides the first
export const TRIP_LIFE = 2 * 60 * 60 * 1000; // a game has to be over this long after it begins
export const TICKET_LIFE = DAY; // or this long after it was handed out, where tickets are signed

export const dayOf = (now) => new Date(now).toISOString().slice(0, 10); // days change at midnight UTC

// Whoever got to a score first stays ahead of a later tie. The whole part is the
// score, and the fraction falls as time goes by.
export const rankToday = (score, now) => score + 0.999 * (1 - (now % DAY) / DAY);
export const rankEver = (score, now) => score + 0.999 * (1 - now / 1e13);

export const NOBODY = { v: 0, day: "", players: 0, here: 0, playing: 0, top: [], news: [], boards: 0 };

// Best trips from before 30 December 2026 were saved with 25 planets at most, so they all had
// the same shape beside their name. A trip has one point for each planet after the first, and
// one more for each catch at the edge of a ring, which about one in six is. So the score says
// closely how many planets there were. A trip that really had 25 hardly ever has 36 points.
export function counted(player) {
  const score = player?.score ?? player?.best;
  return player?.planets === 25 && score >= 36 ? { ...player, planets: Math.min(MOST, Math.round(score * 0.85) + 1) } : player;
}
