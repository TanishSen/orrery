import { createBoard } from "./board.js";
import { STEP, createGame, release, shouldRelease, step, takeOver } from "./engine.js";
import { nextFigure } from "./figures.js";
import { LONGEST, nameProblem, tidyName } from "./names.js";
import { reading } from "./reading.js";
import { headingOf, replay } from "./replay.js";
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
let run; // what the player did, so the game can be flown again. See replay.js
let steps = 0; // since the game began, counting the demo before it
let flight; // how the last trip went
let name = tidyName(store.get("name"));

const board = createBoard(store);
const DEMO_LIMIT = 30 * 60 * 120; // steps. After half an hour the demo starts over

function show(next) {
  mode = next;
  page.dataset.mode = next;
}

function newGame(demo) {
  run = { seed: Math.floor(Math.random() * 2 ** 31), wide: view.wide, start: -1, releases: [] };
  steps = 0;
  game = createGame({ seed: run.seed, heading: headingOf(run.wide), demo });
  view.reset();
}

const demo = () => newGame(true);

// Lifts a short veil, for when the camera jumps back to a first planet.
function veil() {
  view.camera = null;
  $("veil").getAnimations().forEach((a) => a.cancel());
  $("veil").animate([{ opacity: 1 }, { opacity: 0 }], { duration: 420, easing: "ease-out" });
}

// Takes the name out of a form. Returns false, and says why, if it won't do.
function readName(form, needed) {
  const input = form.querySelector("input");
  const typed = tidyName(input.value);
  const problem = typed || needed ? nameProblem(typed) : "";
  complain(form, problem);
  if (problem) {
    input.focus();
    return false;
  }
  name = typed;
  store.set("name", name);
  for (const other of document.querySelectorAll("form input")) other.value = name;
  return true;
}

function complain(form, problem) {
  const input = form.querySelector("input");
  form.querySelector(".problem").textContent = problem;
  if (problem) input.setAttribute("aria-invalid", "true");
  else input.removeAttribute("aria-invalid");
  measure();
}

function start() {
  if (mode === "title") {
    if (!readName($("entry"))) return;
    takeOver(game);
    run.start = steps;
    view.clearRoute();
  } else {
    newGame(false);
    veil();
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
  flight = replay(run) ?? tooLong();
  const { line, fact } = reading(flight, Math.random());
  const next = nextFigure(flight.planets);
  view.makeFigure(game, flight.planets);
  landed = 0;
  $("final").textContent = game.score;
  $("reading").textContent = line;
  $("fact").textContent = fact;
  $("best").textContent = record ? "Your best yet." : best ? `Your best is ${best}.` : "";
  $("next").textContent = next ? `${next.more === 1 ? "One more planet makes" : `${next.more} more planets make`} the ${next.name}.` : "";
  $("place").textContent = "";
  $("say").textContent = `Score ${game.score}. Your planets made the ${view.figure.name}. ${line} ${fact} ${$("best").textContent}`;
  $("join").hidden = Boolean(name) || !game.score;
  complain($("join"), "");
  if (name && game.score) save();
  sound.lost();
  endedAt = performance.now();
  show("over");
  measure();
}

// A trip of more than an hour is too long to fly again, but still gets its figure.
function tooLong() {
  const { score, catches, grazes } = game;
  return { score, catches, grazes, planets: game.at - game.from + 1, leaps: 0, slipped: false, wait: 0 };
}

// Sends the run to the board and says where it put the player.
let sending = null; // the run on its way there, so one trip can't be sent twice at once
async function save() {
  const sent = run;
  sending = sent;
  const { problem, shared, you } = await board.save(name, run, flight);
  if (sending === sent) sending = null;
  if (sent !== run) return; // already flying again
  $("join").hidden = !problem;
  if (problem) {
    complain($("join"), problem);
    forget();
  } else if (you) {
    $("place").textContent = `${name} is number ${you.rank} ${shared ? "of all players" : "on this device"}.`;
  }
  measure();
}

// The name belongs to somebody else, so don't offer it again.
function forget() {
  name = "";
  store.set("name", "");
  $("entry").querySelector("input").value = "";
}

// Back to the title, with the top players in view.
function home() {
  show("title");
  demo();
  veil();
  measure();
  board.load(name);
  if (!view.boardWidth) $("players").showModal();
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
    if (release(game)) {
      run.releases.push(steps);
      sound.letGo();
    }
  } else if (mode === "title" || performance.now() - endedAt > 600) start();
}

function advance(dt) {
  owed += dt;
  while (owed >= STEP) {
    owed -= STEP;
    if (mode === "title" && shouldRelease(game)) release(game);
    steps++;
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
  if (mode === "title" && steps > DEMO_LIMIT) {
    demo();
    veil();
  }
}

let landed = 0; // planets heard reaching the figure

function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000 || 0);
  last = now;
  if (resized) fit(); // just before drawing, so the sky never blinks
  if (!paused) {
    // Behind the title, hold still for people who ask for less motion.
    if (mode !== "title" || !quiet.matches) {
      advance(dt);
      view.track(game, dt);
    }
    // Watch the comet go for a moment before the score comes up.
    if (mode === "play" && view.lostFor > 0.7) end();
    view.draw(game, mode, dt);
    if (mode === "over" && view.landed() > landed) sound.landed(landed++);
  }
  requestAnimationFrame(frame);
}

window.addEventListener("pointerdown", (event) => {
  if (event.button || event.target.closest("button, a, form, dialog, [data-board]")) return;
  press();
});
window.addEventListener("keydown", (event) => {
  if (event.repeat || event.metaKey || event.ctrlKey || event.altKey) return;
  if ($("players").open || event.target.closest?.("input")) return;
  if (event.key === "Escape" || event.key === "p") return pause(!paused);
  if (![" ", "Enter", "ArrowUp"].includes(event.key)) return;
  if (event.target.closest?.("button, a")) return; // let the button do its job
  event.preventDefault();
  press();
});
$("entry").addEventListener("submit", (event) => {
  event.preventDefault();
  start();
});
$("join").addEventListener("submit", (event) => {
  event.preventDefault();
  if (sending !== run && readName($("join"), true)) save();
});
for (const input of document.querySelectorAll("form input")) {
  input.maxLength = LONGEST;
  input.value = name;
  input.addEventListener("input", () => complain(input.form, ""));
}
$("again").addEventListener("click", start);
$("home").addEventListener("click", home);
$("top").addEventListener("click", () => $("players").showModal());
$("players").addEventListener("click", (event) => {
  // The dialog fills the screen, so a tap that misses the list closes it.
  if (!event.target.closest("[data-board]")) $("players").close();
});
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
let resized = false;
new ResizeObserver(() => (resized = true)).observe($("sky"));
function fit() {
  const was = view.wide;
  resized = false;
  view.resize();
  measure();
  if (mode === "title" && was !== view.wide) demo();
  if (paused) view.draw(game, mode, 0);
}
// Tells the view how much room the words and the board take.
function measure() {
  const words = document.querySelector(mode === "over" ? ".over" : ".title");
  view.wordsTop = view.wide ? 0 : words.offsetTop;
  view.boardWidth = $("board").offsetWidth ? view.width - $("board").offsetLeft : 0;
}
const calm = () => (view.still = quiet.matches);
quiet.addEventListener("change", calm);

calm();
measure();
loadStones();
document.fonts?.load("italic 500 20px Cormorant");
document.fonts?.ready.then(measure);
demo();
show("title");
board.load(name);
requestAnimationFrame(frame);

// Handy in the console, and for the browser tests.
globalThis.orrery = {
  get game() {
    return game;
  },
  get run() {
    return run;
  },
  view,
};
