// The top players. A page that names a scoreboard address shares one board with
// everybody; without one, or when it can't be reached, the board is kept on this
// device.

import { figure } from "./figures.js";
import { nameId } from "./names.js";

const SHOWN = 10;
const address = document.querySelector('meta[name="scores"]')?.content;
const SVG = "http://www.w3.org/2000/svg";

const order = (a, b) => b.score - a.score;

export function createBoard(store) {
  let state = { shared: false, players: [], you: null };
  let kept = null; // this device's scores, if they can't be stored
  let owner = null;
  let asked = 0; // counts requests, so a slow answer can't undo a newer one
  let saving = Promise.resolve();

  function local() {
    if (kept) return kept;
    try {
      const saved = JSON.parse(store.get("board"));
      return Array.isArray(saved) ? saved.filter((p) => p?.name && p.score > 0).slice(0, SHOWN) : [];
    } catch {
      return [];
    }
  }

  // Says whose scores these are: whoever holds the key made the name.
  function key() {
    owner ??= store.get("key");
    if (!owner) {
      owner = [...crypto.getRandomValues(new Uint8Array(16))].map((n) => n.toString(16).padStart(2, "0")).join("");
      store.set("key", owner);
    }
    return owner;
  }

  // Asks the shared board. Returns null if there is none or it can't be reached.
  async function ask(options, name = "") {
    if (!address) return null;
    const query = name ? `?name=${encodeURIComponent(name)}` : "";
    try {
      const answer = await fetch(address + query, { signal: AbortSignal.timeout(8000), ...options });
      const body = await answer.json();
      return { status: answer.status, error: body.error, players: answer.ok ? body.players : null, you: body.you };
    } catch {
      return null;
    }
  }

  // The board to show: everybody's if it answered, or else this device's.
  function settle(answer, name) {
    if (Array.isArray(answer?.players)) return { shared: true, players: answer.players, you: answer.you ?? null };
    const players = local();
    const rank = players.findIndex((p) => nameId(p.name) === nameId(name)) + 1;
    return { shared: false, players, you: rank ? { name, score: players[rank - 1].score, rank } : null };
  }

  function saveHere(name, { score, planets }) {
    const same = (p) => nameId(p.name) === nameId(name);
    const before = local().find(same);
    const mine = before && before.score >= score ? { ...before, name } : { name, score, planets };
    const players = [...local().filter((p) => !same(p)), mine].sort(order).slice(0, SHOWN);
    const text = JSON.stringify(players);
    store.set("board", text);
    kept = store.get("board") === text ? null : players;
  }

  async function send(name, run, flight) {
    asked++;
    const answer = await ask({
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name, key: key(), run }),
    });
    const problem = [409, 422].includes(answer?.status) ? answer.error : "";
    if (!problem) {
      saveHere(name, flight);
      state = settle(answer, name);
    }
    draw(state, problem ? "" : name);
    return { problem, shared: state.shared, you: problem ? null : state.you };
  }

  return {
    async load(name) {
      await saving;
      const turn = ++asked;
      const answer = await ask({}, name);
      if (turn !== asked) return; // something newer has been asked since
      state = settle(answer, name);
      draw(state, name);
    },

    // Puts a finished run on the board. Returns where the player stands, or what
    // is wrong with the name.
    save(name, run, flight) {
      const work = saving.then(() => send(name, run, flight));
      saving = work.catch(() => {});
      return work;
    },
  };
}

function draw({ shared, players, you }, name) {
  const mine = nameId(name);
  for (const board of document.querySelectorAll("[data-board]")) {
    const rows = players.map((p) => row(p, nameId(p.name) === mine));
    board.querySelector("ol").replaceChildren(...rows);
    board.querySelector(".empty").hidden = players.length > 0;
    board.querySelector(".where").hidden = shared || !players.length;
    // Below the top players, where you stand yourself.
    const below = board.querySelector(".you");
    below.hidden = !you || players.some((p) => nameId(p.name) === mine);
    if (!below.hidden) below.textContent = `You are number ${you.rank} with ${you.score}.`;
  }
  const [first] = players;
  document.getElementById("leader").textContent = first ? `${first.name} ${first.score}` : "";
}

function row({ name, score, planets }, mine) {
  const li = document.createElement("li");
  if (mine) li.className = "mine";
  const who = document.createElement("span");
  who.className = "who";
  who.textContent = name;
  const points = document.createElement("span");
  points.className = "points";
  points.textContent = score;
  li.append(emblem(planets), who, points);
  return li;
}

// The figure a player's best trip made, small enough to sit beside their name.
function emblem(planets) {
  const { name, points, strokes } = figure(planets);
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", "-14 -14 28 28");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", `The ${name}`);
  const path = document.createElementNS(SVG, "path");
  const place = ([x, y]) => `${(x * 11.5).toFixed(1)} ${(y * 11.5).toFixed(1)}`;
  path.setAttribute("d", strokes.map((line) => `M${line.filter((_, i) => line.length < 40 || i % 8 === 0).map(place).join("L")}`).join(""));
  svg.append(path);
  for (const [x, y] of points) {
    const dot = document.createElementNS(SVG, "circle");
    dot.setAttribute("cx", (x * 11.5).toFixed(1));
    dot.setAttribute("cy", (y * 11.5).toFixed(1));
    dot.setAttribute("r", points.length > 12 ? 1 : 1.5);
    svg.append(dot);
  }
  return svg;
}
