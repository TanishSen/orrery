import { createBoard } from "./board.js";
import { createBuzz } from "./buzz.js";
import { STEP, carryOn, createGame, release, shouldRelease, step, takeOver } from "./engine.js";
import { nextFigure } from "./figures.js";
import { createLive } from "./live.js";
import { LONGEST, nameProblem, tidyName } from "./names.js";
import { createPanel, place } from "./panel.js";
import { PIN, pinProblem } from "./pins.js";
import { reading } from "./reading.js";
import { headingOf, replay } from "./replay.js";
import { createSound } from "./sound.js";
import { SKIES } from "./skies.js";
import { loadStones } from "./sphere.js";
import { MOST_LIVES, earned, starsOf } from "./stars.js";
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
  remove: (key) => {
    try {
      localStorage.removeItem(`orrery.${key}`);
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
let known = store.get("known"); // what the server last called this player

const board = createBoard(store);
const buzz = createBuzz(store);
const panel = createPanel({ store, quiet });
const meta = document.querySelector('meta[name="live"]');
const live = createLive({ address: meta?.content, board: meta?.dataset.boardAt, store });
page.toggleAttribute("data-scores-only", Boolean(meta?.hasAttribute("data-scores-only"))); // no live panel
const DEMO_LIMIT = 30 * 60 * 120; // steps. After half an hour the demo starts over

function show(next) {
  mode = live.doing = panel.mode = next;
  page.dataset.mode = next;
}

function newGame(demo) {
  // The server hands out the seeds, so a game that counts can't be practised first.
  run = { seed: live.ticket?.seed ?? Math.floor(Math.random() * 2 ** 31), wide: view.wide, start: -1, releases: [], lives: [] };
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

// Takes the name from the title. Returns false, and says why, if it won't do.
function readName() {
  const typed = tidyName($("name").value);
  const problem = typed ? nameProblem(typed) : "Add a name to play.";
  complain(problem);
  if (problem) {
    $("name").focus();
    return false;
  }
  rename(typed);
  return true;
}

function rename(value) {
  name = value;
  store.set("name", name);
  $("name").value = name;
  board.know(live.me, name);
}

function complain(problem) {
  $("name-problem").textContent = problem;
  if (!problem) claimed = "";
  offerWho();
  if (problem) $("name").setAttribute("aria-invalid", "true");
  else $("name").removeAttribute("aria-invalid");
  measure();
}

// The name belongs to somebody else. Offers another, if there is one.
let claimed = ""; // a name that is taken, maybe by this very person on another device
function refuse({ problem, other }) {
  if (mode !== "title") home();
  const asked = name;
  rename(live.me?.name ?? "");
  if (other) $("name").value = other;
  if (other !== undefined) claimed = asked;
  complain(problem);
  $("name").focus();
}

// The small button over the name: the profile, or the way in with a PIN.
function offerWho() {
  if (!$("who")) return;
  $("who").hidden = !["live", "demo"].includes(live.status);
  $("who").textContent = claimed ? "That's me" : live.me ? "Profile" : "I have a PIN";
}

// Nobody flies without a name. The first time, the server has to agree to it.
let joining = false;
async function start() {
  if (joining || (mode === "title" && !readName())) return;
  if (live.me?.name !== name || !live.ticket) {
    const from = mode;
    joining = true;
    page.toggleAttribute("data-joining", true);
    const answer = await live.join(name);
    if (!answer.problem) await live.ready();
    joining = false;
    page.toggleAttribute("data-joining", false);
    if (mode !== from) return;
    if (answer.problem) return refuse(answer);
  }
  begin();
}

function begin() {
  // The seed can arrive while they press play. Only a game with that seed counts.
  if (mode === "title" && (!live.ticket || live.ticket.seed === run.seed)) {
    takeOver(game);
    run.start = steps;
    view.clearRoute();
  } else {
    newGame(false);
    veil();
  }
  verdict = null;
  live.begin(run, steps);
  setScore(0);
  showStars();
  show("play");
  document.activeElement?.blur();
}

// The life stars that could be used now. The server has the last word on them.
const starsNow = () => (live.me?.stars ?? 0) + earned(game.score, game.seed) - run.lives.length;
const counts = () => live.follows(run) && ["live", "demo"].includes(live.status);

function showStars() {
  const el = $("stars");
  if (!el) return;
  view.starry = counts(); // whether to mark the planet that brings the next one
  const n = counts() ? starsNow() : 0;
  const text = n > 0 ? `★ ${n}` : "";
  if (el.textContent === text) return;
  const more = text && !el.hidden;
  el.textContent = text;
  el.hidden = !text;
  el.setAttribute("aria-label", starsOf(Math.max(0, n)));
  if (text && !quiet.matches) el.animate([{ transform: `scale(${more ? 1.3 : 0.6})` }, { transform: "scale(1)" }], { duration: 480, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" });
}

// The comet is lost. Somebody with a star is asked whether to carry on.
const ASK = 10_000;
let asking = null; // { until }
let lostStep = 0; // when the comet was lost
function ask() {
  if (!$("ask") || !game.score || run.lives.length >= MOST_LIVES || !counts() || starsNow() < 1) return end();
  asking = { until: performance.now() + ASK };
  page.toggleAttribute("data-asking", true);
  const n = starsNow();
  $("ask-stars").textContent = `You have ${starsOf(n)}. Use one to go on from your last planet with your ${game.score} points.`;
  $("ask-left").getAnimations().forEach((a) => a.cancel());
  $("ask-left").animate([{ transform: "scaleX(1)" }, { transform: "scaleX(0)" }], { duration: ASK, fill: "forwards" });
  setTimeout(() => asking && $("carry").focus({ preventScroll: true }), 700); // not under a finger still on the space key
}

function answer(yes) {
  if (!asking) return;
  asking = null;
  page.toggleAttribute("data-asking", false);
  document.activeElement?.blur();
  if (yes && counts() && carryOn(game)) {
    steps = lostStep;
    run.lives.push(steps);
    owed = 0;
    view.carryOn();
    live.progress(run, steps);
    return showStars();
  }
  end();
}

function end() {
  live.done(run);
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
  here = game.score ? board.keep(flight) : 0;
  $("say").textContent = `Score ${game.score}. Your planets made the ${view.figure.name}. ${line} ${fact} ${$("best").textContent}`;
  sound.lost();
  endedAt = performance.now();
  show("over");
  tellPlace();
  measure();
}

// A trip of more than an hour is too long to fly again, but still gets its figure.
function tooLong() {
  const { score, catches, grazes } = game;
  return { score, catches, grazes, planets: game.at - game.from + 1, leaps: 0, slipped: false, wait: 0 };
}

// Says where the trip put the player, once the server has flown it too.
let verdict = null; // what the server made of the last trip
let here = 0; // where it stands on this device
function tellPlace() {
  let text = "";
  if (!game.score) text = "";
  else if (verdict?.me) {
    const { rank, rankToday } = verdict.me;
    // A new day may have begun since they landed, and nobody has a place in it yet.
    const places = [rankToday && `${place(rankToday)} today`, rank && `${place(rank)} of all time`].filter(Boolean);
    text = places.length ? `You are ${places.join(" and ")}.` : "";
  } else if (verdict) text = `${verdict.reason ?? "That trip could not be checked."} It stays on this device.`;
  else if (!live.follows(run)) text = `${name} is number ${here} on this device.`;
  else if (live.status !== "live" && live.status !== "demo") text = "This trip will count when you are connected again.";
  const stars = verdict?.me?.stars;
  if (stars) text = `${text} You have ${starsOf(stars)}.`.trim();
  $("place").textContent = text;
}

live.on("status", (status) => {
  panel.status = status;
  if (status === "offline") board.share(null);
  if (mode === "over") tellPlace();
  offerWho();
});
live.on("me", (me) => {
  panel.me = me;
  // They have changed their name on another device.
  if (me && known && me.name !== known && name === known) rename(me.name);
  if (me && me.name !== known) store.set("known", (known = me.name));
  board.know(me, name);
  offerWho();
  if (me && $("profile")?.open) showProfile();
  if ($("tip")) $("tip").textContent = me?.stars ? `You have ${starsOf(me.stars)}.` : "About 30 points earn a life star.";
  if (mode !== "play" && me) best = Math.max(best, me.best);
});
live.on("live", (view) => panel.show(view));
live.on("rank", (rank) => (panel.rank = rank));
live.on("board", (players) => board.share(players));
live.on("over", ({ run: flown, me }) => judge({ run: flown, me }));
live.on("void", ({ run: flown, reason }) => judge({ run: flown, reason }));
live.on("refused", (answer) => mode === "title" && refuse(answer));
live.on("ticket", ({ seed }) => {
  if (mode !== "title" || joining || seed === run.seed) return lift();
  demo();
  veil();
  lift();
});
live.on("forgotten", forgetHere);
// The game has new rules, so this page is too old to count. It gets the new one once.
live.on("old", () => {
  try {
    if (mode !== "title" || Date.now() - (sessionStorage.getItem("orrery.renewed") ?? 0) < 60_000) return;
    sessionStorage.setItem("orrery.renewed", Date.now());
    location.reload();
  } catch {}
});

function forgetHere() {
  best = 0;
  store.set("best", 0);
  known = null;
  store.remove("known");
  board.clear();
  rename("");
}

function judge(answer) {
  if (answer.run !== run) return;
  verdict = answer;
  // The server didn't wait any longer, or the line was lost.
  if (asking) {
    asking = null;
    page.toggleAttribute("data-asking", false);
    return end();
  }
  if (mode === "over") tellPlace();
}

// The sky waits a moment behind the veil, so that it opens on the server's seed.
function lift() {
  if (!page.hasAttribute("data-waiting")) return;
  page.removeAttribute("data-waiting");
  veil();
}

// Back to the title, with the top players in view.
function home() {
  show("title");
  demo();
  veil();
  measure();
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
  if (value === paused || (value && (mode !== "play" || asking))) return;
  paused = value;
  page.toggleAttribute("data-paused", paused);
}

// The one control. What it does depends on where you are.
function press() {
  if (asking) return;
  if (paused) return pause(false);
  if (mode === "play") {
    if (release(game)) {
      run.releases.push(steps);
      live.progress(run, steps);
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
          showStars();
          const before = earned(game.score - event.points, game.seed);
          if (counts() && earned(game.score, game.seed) > before) view.starred(event.planet);
          sound.caught(game.catches, event.graze);
          buzz.caught(event.graze);
        }
      }
      if (event.type === "lost") lostStep = steps;
      if (mode === "play") live.progress(run, steps, event.type === "lost");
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
  if (asking && now > asking.until) answer(false);
  if (!paused && !asking) {
    // Behind the title, hold still for people who ask for less motion.
    if (mode !== "title" || !quiet.matches) {
      advance(dt);
      view.track(game, dt);
    }
    // Watch the comet go for a moment before the score comes up.
    if (mode === "play" && view.lostFor > 0.7) ask();
    view.draw(game, mode, dt);
    if (view.sky !== around) paintAround(view.sky);
    panel.follow(view.onScreen(game.comet));
    if (mode === "over" && view.landed() > landed) sound.landed(landed++);
  } else if (view.stale) view.draw(game, mode, 0); // nothing moves, but the picture was lost
  requestAnimationFrame(frame);
}

// The small words, and what a phone shows around the page, follow the sky.
let around = 0;
function paintAround(sky) {
  around = sky;
  const { light, line } = SKIES[sky];
  document.querySelector('meta[name="theme-color"]').content = light[1];
  page.style.setProperty("--sky", light[1]);
  page.style.setProperty("--mist", sky ? `rgb(${line})` : "");
}

// The touch that wakes the panel does nothing else, unless a trip is going on.
const woke = () => {
  const slept = live.status === "paused" && mode !== "play";
  live.touch();
  return slept;
};
window.addEventListener("pointerdown", (event) => {
  if (woke() || event.button || event.target.closest("button, a, form, dialog, [data-board]")) return;
  press();
});
// Somebody who only watches is still there.
window.addEventListener("pointermove", () => live.touch(), { passive: true });
window.addEventListener("keydown", (event) => {
  if (event.repeat || event.metaKey || event.ctrlKey || event.altKey) return;
  if (woke() || document.querySelector("dialog[open]") || event.target.closest?.("input")) return;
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
$("name").maxLength = LONGEST;
$("name").value = name;
$("name").addEventListener("input", () => complain(""));
$("again").addEventListener("click", start);
$("home").addEventListener("click", home);
$("top").addEventListener("click", () => $("players").showModal());
$("about").addEventListener("click", () => {
  $("forget-later").textContent = "";
  $("privacy").showModal();
});
for (const dialog of document.querySelectorAll("dialog")) {
  // A dialog fills the screen, so a tap that misses what it says closes it.
  dialog.addEventListener("click", (event) => event.target.closest("[data-board], .prose") || dialog.close());
}
$("forget").addEventListener("click", async () => {
  const done = live.forget();
  forgetHere();
  if (!(await done)) {
    $("forget-later").textContent = "You are not connected now. You will be forgotten as soon as this page is open with a connection.";
    return;
  }
  $("privacy").close();
  $("say").textContent = "You have been forgotten.";
});
// --- The profile, and playing on as the same player on another device --------

function showProfile() {
  const { me } = live;
  const facts = [best ? `Best score ${best.toLocaleString("en")}.` : "No score yet.", `${starsOf(me.stars ?? 0)}.`];
  $("profile-facts").textContent = facts.join(" ");
  $("pin-label").textContent = me.pin ? "New PIN" : `PIN, ${PIN} digits`;
  $("pin-note").textContent = me.pin
    ? "On another device, choose “I have a PIN” and type your name and PIN. A new PIN signs out your other devices."
    : `Set a PIN to play as ${me.name} on your other devices too. Don't use one you have for anything else, like your bank or phone. Remember it, because it can't be sent to you.`;
  $("sign-out").hidden = !me.pin;
}

function tellIn(form, problem, said = "") {
  const field = form.querySelector("[aria-describedby]");
  form.querySelector(".problem").textContent = problem ?? "";
  $("profile-said").textContent = said;
  if (problem) {
    field.setAttribute("aria-invalid", "true");
    field.focus();
  } else field.removeAttribute("aria-invalid");
}

// One question to the server at a time from each form.
function onSubmit(form, act) {
  let busy = false;
  form?.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (busy) return;
    busy = true;
    form.toggleAttribute("data-busy", true);
    try {
      await act(form);
    } finally {
      busy = false;
      form.toggleAttribute("data-busy", false);
    }
  });
  form?.addEventListener("input", () => tellIn(form));
}

$("who")?.addEventListener("click", () => {
  if (live.me && !claimed) {
    $("new-name").value = live.me.name;
    $("new-pin").value = "";
    tellIn($("rename-form"));
    tellIn($("pin-form"));
    showProfile();
    return $("profile").showModal();
  }
  const { me } = live;
  $("signin-name").value = claimed || name;
  $("signin-pin").value = "";
  $("signin-warning").textContent = me && !me.pin ? `This device plays as ${me.name} now. ${me.name} has no PIN, so you can't go back to that player.` : "";
  tellIn($("signin-form"));
  $("signin").showModal();
  if ($("signin-name").value) $("signin-pin").focus();
});

onSubmit($("rename-form"), async (form) => {
  const wish = tidyName($("new-name").value);
  const problem = nameProblem(wish);
  if (problem) return tellIn(form, problem);
  if (!["live", "demo"].includes(live.status)) return tellIn(form, "You are not connected now. Try again in a moment.");
  const answer = await live.join(wish);
  if (answer.problem) return tellIn(form, answer.problem);
  if (answer.offline) return tellIn(form, "The connection was lost. Your name changes as soon as it is back.");
  complain("");
  rename(wish);
  tellIn(form, "", `You are ${wish} now.`);
});

onSubmit($("pin-form"), async (form) => {
  const pin = $("new-pin").value.trim();
  const problem = pinProblem(pin) || (await live.setPin(pin)).problem;
  if (problem) return tellIn(form, problem);
  $("new-pin").value = "";
  tellIn(form, "", "Your PIN is saved.");
});

onSubmit($("signin-form"), async (form) => {
  const { me, problem } = await live.signIn($("signin-name").value, $("signin-pin").value.trim());
  $("signin-pin").value = "";
  if (problem) return tellIn(form, problem);
  best = me.best;
  store.set("best", best);
  board.clear();
  rename(me.name);
  complain("");
  $("signin").close();
  $("say").textContent = `You are playing as ${me.name}.`;
});

$("sign-out")?.addEventListener("click", async () => {
  const { problem } = await live.signOut();
  if (problem) return tellIn($("pin-form"), problem);
  forgetHere();
  $("profile").close();
  $("say").textContent = "You are signed out on this device.";
});

$("carry")?.addEventListener("click", () => answer(true));
$("stop")?.addEventListener("click", () => answer(false));
$("resume").addEventListener("click", () => pause(false));
$("sound").addEventListener("click", (event) => {
  // After a mouse click, give the space key back to the comet.
  if (event.detail) $("sound").blur();
  sound.set(!sound.on);
  $("sound").setAttribute("aria-pressed", sound.on);
  $("sound").textContent = sound.on ? "Sound on" : "Sound off";
  if (sound.on) sound.caught(0);
});

// A page kept from before the switch existed plays on without it.
if (buzz.able && $("buzz")) {
  const show = () => {
    $("buzz").setAttribute("aria-pressed", buzz.on);
    $("buzz").textContent = buzz.on ? "Vibration on" : "Vibration off";
  };
  $("buzz").addEventListener("click", () => {
    buzz.set(!buzz.on);
    show();
    buzz.caught(); // so that they feel what they turned on
  });
  show();
  $("buzz").hidden = false;
}

document.addEventListener("visibilitychange", () => {
  if (document.hidden) pause(true);
  else view.stale = true; // not every browser says what it threw away in the meantime
});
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
board.know(null, name);
panel.status = live.status;
if (live.status === "offline") lift();
else setTimeout(lift, 700);
requestAnimationFrame(frame);

// Handy in the console, and for the browser tests.
globalThis.orrery = {
  get game() {
    return game;
  },
  get run() {
    return run;
  },
  live,
  view,
};
