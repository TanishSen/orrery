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
  let state = { shared: false, players: local(), you: null };

  function local() {
    try {
      const saved = JSON.parse(store.get("board"));
      return Array.isArray(saved) ? saved.filter((p) => p?.name && p.score > 0).slice(0, SHOWN) : [];
    } catch {
      return [];
    }
  }

  // Says whose scores these are: whoever holds the key made the name.
  function key() {
    let mine = store.get("key");
    if (!mine) {
      mine = [...crypto.getRandomValues(new Uint8Array(16))].map((n) => n.toString(16).padStart(2, "0")).join("");
      store.set("key", mine);
    }
    return mine;
  }

  async function ask(options, name = "") {
    const query = name ? `?name=${encodeURIComponent(name)}` : "";
    const answer = await fetch(address + query, { signal: AbortSignal.timeout(8000), ...options });
    const body = await answer.json();
    if (answer.ok && Array.isArray(body.players)) state = { shared: true, players: body.players, you: body.you ?? null };
    return { status: answer.status, ...body };
  }

  function saveHere(name, { score, planets }) {
    const others = local().filter((p) => nameId(p.name) !== nameId(name));
    const before = local().find((p) => nameId(p.name) === nameId(name));
    const mine = before && before.score >= score ? { ...before, name } : { name, score, planets };
    const players = [...others, mine].sort(order).slice(0, SHOWN);
    store.set("board", JSON.stringify(players));
    const rank = players.indexOf(mine) + 1;
    return { players, you: rank ? { name, score: mine.score, rank } : null };
  }

  return {
    get state() {
      return state;
    },

    async load(name) {
      if (address) {
        try {
          await ask({}, name);
        } catch {} // out of reach: the board on this device will do
      }
      draw(state, name);
    },

    // Puts a finished run on the board. Returns where the player stands, or what
    // is wrong with the name.
    async save(name, run, flight) {
      let problem = "";
      if (address) {
        try {
          const sent = await ask({
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ name, key: key(), run }),
          });
          if (sent.status === 409 || sent.status === 422) problem = sent.error;
        } catch {}
      }
      const here = problem ? null : saveHere(name, flight);
      if (here && !state.shared) state = { shared: false, ...here };
      draw(state, name);
      return { problem, shared: state.shared, you: problem ? null : state.you };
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
  const { points, strokes } = figure(planets);
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", "-14 -14 28 28");
  svg.setAttribute("aria-hidden", "true");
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
