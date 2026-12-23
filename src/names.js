// What a player can be called. The scoreboard's server checks names with this too.

export const LONGEST = 16;

export const tidyName = (name) => String(name ?? "").normalize("NFKC").replace(/\s+/g, " ").trim();

// Two names that differ only in capitals are the same player.
export const nameId = (name) => tidyName(name).toLowerCase();

// Returns what is wrong with a name, or "" if nothing is.
export function nameProblem(name) {
  const tidy = tidyName(name);
  const length = [...tidy].length;
  if (length < 2) return "Use at least two letters.";
  if (length > LONGEST) return `Use ${LONGEST} letters or fewer.`;
  if (!/^[\p{L}\p{N}][\p{L}\p{M}\p{N} .'_-]*$/u.test(tidy)) return "Use letters, numbers and spaces.";
  return "";
}
