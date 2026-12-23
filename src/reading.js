// A line about the player, taken from how they really flew, and the fact behind it.

const LINES = {
  first: ["Every chart starts with one planet."],
  bold: ["You look past the next step.", "You would rather jump than wait.", "You see further than the next planet."],
  edge: ["You like the edge.", "You cut it fine, and it works.", "You trust yourself with very little room."],
  loyal: ["You find it hard to leave a good thing.", "You always stay for one more turn."],
  patient: ["You wait for the right moment.", "You take your time, and you mean to.", "You look twice before you leap."],
  quick: ["You trust your first instinct.", "You don't wait to be sure.", "You move while others are still looking."],
  steady: ["You keep your own rhythm.", "You are steady when things speed up.", "You find a pace and hold it."],
};

const times = (n) => (n === 1 ? "once" : n === 2 ? "twice" : `${n} times`);

function kind({ catches, grazes, leaps, slipped, wait }) {
  if (!catches) return "first";
  if (leaps) return "bold";
  if (grazes >= 2 && grazes / catches >= 0.3) return "edge";
  if (slipped) return "loyal";
  if (!wait) return "steady";
  if (wait >= 1.2) return "patient";
  if (wait <= 0.6) return "quick";
  return "steady";
}

function fact(is, { catches, grazes, leaps, wait }) {
  if (is === "first") return "Let go when the dotted line turns gold.";
  if (is === "bold") return `You leapt past a planet ${times(leaps)} in this trip.`;
  if (is === "edge") return `${grazes} of your ${catches} catches only just touched the ring.`;
  if (is === "loyal") return "The last ring wore out before you let go.";
  if (!wait) return `You caught ${catches === 1 ? "one planet" : `${catches} planets`} in this trip.`;
  return `On average you flew ${wait.toFixed(1)} turns of a ring before letting go.`;
}

// `pick` is a number from 0 to 1 that chooses between lines that mean the same.
export function reading(flight, pick = 0) {
  const is = kind(flight);
  const lines = LINES[is];
  return { line: lines[Math.floor(pick * lines.length) % lines.length], fact: fact(is, flight) };
}
