// What both stores and the live server agree on.

export const TOP = 5; // players in the small live panel
export const SHOWN = 10; // players on the all-time board
export const PIECE = 50; // players in one piece of the whole list
export const DAY = 24 * 60 * 60 * 1000;
export const KEEP = 365 * DAY; // a player who stays away this long is forgotten
export const DEVICES = 10; // that a player can sign in on with a PIN, besides the first
export const TRIP_LIFE = 2 * 60 * 60 * 1000; // a game has to be over this long after it begins

export const dayOf = (now) => new Date(now).toISOString().slice(0, 10); // days change at midnight UTC

// Whoever got to a score first stays ahead of a later tie. The whole part is the
// score, and the fraction falls as time goes by.
export const rankToday = (score, now) => score + 0.999 * (1 - (now % DAY) / DAY);
export const rankEver = (score, now) => score + 0.999 * (1 - now / 1e13);

export const NOBODY = { v: 0, day: "", players: 0, here: 0, playing: 0, top: [], news: [], boards: 0 };
