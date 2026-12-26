// The top players of all time: everybody's while the live server answers, and
// otherwise the best trips flown on this device.

import { figure } from "./figures.js";
import { nameId } from "./names.js";

const SHOWN = 10;
const SVG = "http://www.w3.org/2000/svg";

const order = (a, b) => b.score - a.score;

export function createBoard(store) {
  let kept = null; // this device's scores, if they can't be stored
  let shared = null; // everybody's, while we're connected
  let me = null;
  let name = "";

  function local() {
    if (kept) return kept;
    try {
      const saved = JSON.parse(store.get("board"));
      return Array.isArray(saved) ? saved.filter((p) => p?.name && p.score > 0).slice(0, SHOWN) : [];
    } catch {
      return [];
    }
  }

  const isMine = (p) => (shared ? p.id === me?.id : nameId(p.name) === nameId(name));

  function draw() {
    const players = shared ?? local();
    for (const board of document.querySelectorAll("[data-board]")) {
      board.querySelector("ol").replaceChildren(...players.map((p) => row(p, isMine(p))));
      board.querySelector(".empty").hidden = players.length > 0;
      board.querySelector(".where").hidden = Boolean(shared) || !players.length;
      const you = board.querySelector(".you");
      const text = shared && me?.trips ? record(me, players.some(isMine)) : "";
      you.hidden = !text;
      you.textContent = text;
    }
    const [first] = players;
    document.getElementById("leader").textContent = first ? `${first.name} ${first.score}` : "";
  }

  return {
    // Everybody's top players, or null when there is nobody to ask.
    share(players) {
      shared = players;
      draw();
    },
    know(player, called) {
      me = player;
      name = called;
      draw();
    },
    // Keeps a trip on this device. Returns where it stands here.
    keep({ score, planets }) {
      const same = (p) => nameId(p.name) === nameId(name);
      const before = local().find(same);
      const mine = before && before.score >= score ? { ...before, name } : { name, score, planets };
      const players = [...local().filter((p) => !same(p)), mine].sort(order).slice(0, SHOWN);
      const text = JSON.stringify(players);
      store.set("board", text);
      kept = store.get("board") === text ? null : players;
      if (!shared) draw();
      return players.indexOf(mine) + 1;
    },
    clear() {
      kept = null;
      store.remove("board");
      draw();
    },
  };
}

// What you have done so far, and where you stand if the list doesn't show it.
function record({ rank, best, trips, catches }, listed) {
  const stand = rank && !listed ? `You are number ${rank} with ${best}. ` : "";
  const many = (n, word) => `${n.toLocaleString("en")} ${word}${n === 1 ? "" : "s"}`;
  return `${stand}You have caught ${many(catches, "planet")} in ${many(trips, "trip")}.`;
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
    dot.setAttribute("r", points.length > 25 ? 0.6 : points.length > 12 ? 1 : 1.5);
    svg.append(dot);
  }
  return svg;
}
