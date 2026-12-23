import { STEP, createGame, release, shouldRelease, step, takeOver } from "./engine.js";
import { createSound } from "./sound.js";
import { loadStones } from "./sphere.js";
import { View } from "./view.js";

const $ = (id) => document.getElementById(id);
const page = document.documentElement;
const quiet = matchMedia("(prefers-reduced-motion: reduce)");

const view = new View($("sky"));
const sound = createSound();
const store = {
  get: (key) => {
    try {
      return localStorage.getItem(`orrery.${key}`);
    } catch {
      return null; // storage can be switched off; the game still works
    }
  },
  set: (key, value) => {
    try {
      localStorage.setItem(`orrery.${key}`, value);
    } catch {}
  },
};

let mode; // "title", "play" or "over"
let paused = false;
let game;
let best = Number(store.get("best")) || 0;
let endedAt = 0;
let last = 0;
let owed = 0;

const heading = () => (view.wide ? 0 : -Math.PI / 2);
const seed = () => Math.floor(Math.random() * 2 ** 31);

function show(next) {
  mode = next;
  page.dataset.mode = next;
}

function demo() {
  game = createGame({ seed: seed(), heading: heading(), demo: true });
  view.reset();
}

function start() {
  if (mode === "title") {
    takeOver(game);
    view.clearRoute();
  } else {
    game = createGame({ seed: seed(), heading: heading() });
    view.reset();
    view.camera = null;
    // Lift a short veil, since the camera jumps back to the first planet.
    $("veil").getAnimations().forEach((a) => a.cancel());
    $("veil").animate([{ opacity: 1 }, { opacity: 0 }], { duration: 420, easing: "ease-out" });
  }
  setScore(0);
  show("play");
  document.activeElement?.blur();
}

function end() {
  const record = game.score > best;
  if (record) {
    best = game.score;
    store.set("best", best);
  }
  $("final").textContent = game.score;
  $("verdict").textContent = verdict(record);
  $("say").textContent = `Score ${game.score}. ${record ? "Your best yet." : `Best ${best}.`}`;
  sound.lost();
  endedAt = performance.now();
  show("over");
}

function verdict(record) {
  if (game.score < 2) return "Let go when the dotted line turns gold.";
  return record ? "Your best yet" : `Best ${best}`;
}

function setScore(value) {
  const el = $("score");
  if (el.textContent === String(value)) return;
  el.textContent = value;
  if (value && !quiet.matches) {
    el.animate([{ transform: "scale(1.16)" }, { transform: "scale(1)" }], {
      duration: 380,
      easing: "cubic-bezier(0.2, 0.8, 0.2, 1)",
    });
  }
}

function pause(value) {
  if (value === paused || (value && mode !== "play")) return;
  paused = value;
  page.toggleAttribute("data-paused", paused);
}

// The one control. What it does depends on where you are.
function press() {
  if (paused) return pause(false);
  if (mode === "play") {
    if (release(game)) sound.letGo();
  } else if (mode === "title" || performance.now() - endedAt > 600) start();
}

function advance(dt) {
  owed += dt;
  while (owed >= STEP) {
    owed -= STEP;
    if (mode === "title" && shouldRelease(game)) release(game);
    for (const event of step(game)) {
      if (event.type === "catch") {
        view.dressPlanets(game);
        view.caught(event, game.at);
        if (mode === "play") {
          setScore(game.score);
          sound.caught(game.catches, event.graze);
        }
      }
    }
  }
}

function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000 || 0);
  last = now;
  if (!paused) {
    // Behind the title, hold still for people who ask for less motion.
    if (mode !== "title" || !quiet.matches) {
      advance(dt);
      view.track(game, dt);
    }
    // Watch the comet go for a moment before the score comes up.
    if (mode === "play" && view.lostFor > 0.7) end();
    view.draw(game, mode, dt);
  }
  requestAnimationFrame(frame);
}

window.addEventListener("pointerdown", (event) => {
  if (event.button || event.target.closest("button, a")) return;
  press();
});
window.addEventListener("keydown", (event) => {
  if (event.repeat || event.metaKey || event.ctrlKey || event.altKey) return;
  if (event.key === "Escape" || event.key === "p") return pause(!paused);
  if (![" ", "Enter", "ArrowUp"].includes(event.key)) return;
  if (event.target.closest?.("button, a")) return; // let the button do its job
  event.preventDefault();
  press();
});
$("play").addEventListener("click", start);
$("again").addEventListener("click", start);
$("resume").addEventListener("click", () => pause(false));
$("sound").addEventListener("click", (event) => {
  // After a mouse click, give the space key back to the comet.
  if (event.detail) $("sound").blur();
  sound.set(!sound.on);
  $("sound").setAttribute("aria-pressed", sound.on);
  $("sound").textContent = sound.on ? "Sound on" : "Sound off";
  if (sound.on) sound.caught(0);
});

document.addEventListener("visibilitychange", () => document.hidden && pause(true));
window.addEventListener("blur", () => pause(true));
window.addEventListener("resize", () => {
  const was = view.wide;
  view.resize();
  measure();
  if (mode === "title" && was !== view.wide) demo();
});
const measure = () => (view.wordsTop = view.wide ? 0 : document.querySelector(".title").offsetTop);
const calm = () => (view.still = quiet.matches);
quiet.addEventListener("change", calm);

calm();
measure();
loadStones();
document.fonts?.load("italic 500 20px Cormorant");
document.fonts?.ready.then(measure);
demo();
show("title");
requestAnimationFrame(frame);

// Handy in the console, and for the browser tests.
globalThis.orrery = {
  get game() {
    return game;
  },
  view,
};
