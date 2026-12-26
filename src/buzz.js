// A short buzz in the hand. Only phones and tablets have one to give, and Safari on an
// iPhone doesn't let a page ask for it, so there the game simply goes without.

const CATCH = 18; // milliseconds. Many phones can't be felt below about 15
const EDGE = [14, 45, 22]; // a catch that only just touched the ring

export function createBuzz(store) {
  const able = typeof navigator.vibrate === "function" && matchMedia("(pointer: coarse)").matches;
  let on = store.get("buzz") !== "off";

  return {
    able,
    get on() {
      return on;
    },
    set(value) {
      on = value;
      store.set("buzz", on ? "on" : "off");
    },
    caught(graze) {
      if (able && on) navigator.vibrate(graze ? EDGE : CATCH);
    },
  };
}
