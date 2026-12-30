// The PIN that lets a player go on with their name on another device. The server checks
// it with this too.

export const PIN = 6; // digits

// Returns what is wrong with a PIN, or "" if nothing is. The first ones anybody would
// try are refused.
export function pinProblem(pin) {
  if (typeof pin !== "string" || !/^[0-9]{6}$/.test(pin)) return `Use ${PIN} digits.`;
  const steps = [...pin].slice(1).map((d, i) => d - pin[i]);
  const row = Math.abs(steps[0]) <= 1 && steps.every((s) => s === steps[0]); // 111111, 123456, 654321
  const few = new Set(pin).size < 3; // 121212, 111222
  const twice = pin.slice(0, 3) === pin.slice(3); // 123123
  const doubled = /^(.)\1(.)\2(.)\3$/.test(pin); // 112233
  return row || few || twice || doubled ? "That one is easy to guess. Pick another." : "";
}
