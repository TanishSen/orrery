// The small panel of glass at the top: who is ahead today, as it happens. It only
// touches the rows that change, and never asks the browser where anything is, so it
// costs the game nothing.

const WORDS = { connecting: "Connecting", live: "Live", reconnecting: "Reconnecting", paused: "Paused", offline: "Offline", demo: "Demo" };
const NOBODY = { connecting: "", paused: "Tap or click to see who is here.", offline: "Scores stay on this device." };
const STATES = { playing: "flying now", idle: "idle", disconnected: "lost their connection", gone: "not here now" };
const SAID = 3200; // how long a piece of news stays

const $ = (id) => document.getElementById(id);
const make = (tag, className) => Object.assign(document.createElement(tag), { className });
const set = (el, text) => el.textContent === text || (el.textContent = text);

export const place = (n) => {
  const end = n % 100 > 10 && n % 100 < 14 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th");
  return `${n.toLocaleString("en")}${end}`;
};

export function createPanel({ store, quiet }) {
  const panel = $("live");
  const list = panel.querySelector("ol");
  const rows = new Map(); // player id -> their row
  const small = matchMedia("(max-width: 740px), (max-height: 480px)");
  const tall = matchMedia("(max-aspect-ratio: 21 / 20)"); // the comet flies up, towards the panel
  const short = matchMedia("(max-height: 699px)"); // no room beside the figure at the end
  let mode = "title";
  let status = "connecting";
  let view = { here: 0, playing: 0, players: 0, top: [] };
  let me = null;
  let below = null; // where I stand, when I'm not in the list

  // Only counted while it is true.
  function count() {
    const told = status === "live" || status === "demo";
    const n = told ? view.playing || view.here : 0;
    set($("live-count").querySelector("b"), n ? n.toLocaleString("en") : "");
    set($("live-count").querySelector(".unit"), n ? (view.playing ? " playing" : " here") : "");
    $("live-count").hidden = !n;
  }

  function draw() {
    panel.dataset.status = status;
    set($("live-word"), WORDS[status]);
    count();
    const mine = view.top.findIndex((p) => p.id === me?.id) + 1;
    const rank = mine || below?.rank;
    set($("live-rank"), rank ? place(rank) : "");

    const empty = panel.querySelector(".empty");
    empty.hidden = view.top.length > 0;
    set(empty, NOBODY[status] ?? "No trips yet today.");
    const own = panel.querySelector(".own");
    own.hidden = Boolean(mine) || !below?.rank;
    if (!own.hidden) set(own, `You are ${place(below.rank)} with ${below.score}`);
    order();
  }

  function order() {
    const old = [...list.children];
    const next = view.top.map((p, i) => {
      const row = rows.get(p.id) ?? makeRow(p.id);
      fill(row, p, i);
      return row.li;
    });
    if (old.length === next.length && old.every((li, i) => li === next[i])) return;
    list.replaceChildren(...next);
    for (const [id] of rows) if (!view.top.some((p) => p.id === id)) rows.delete(id);
    next.forEach((li, i) => {
      const was = old.indexOf(li);
      if (was === i) return;
      if (was > i) hint(li, "up");
      if (quiet.matches || document.hidden) return;
      const from = was < 0 ? { opacity: 0 } : { transform: `translateY(${(was - i) * 100}%)` };
      li.animate([from, {}], { duration: 420, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" });
    });
  }

  function makeRow(id) {
    const li = make("li", "");
    const [rank, who, run, points] = ["rank", "who", "run", "points"].map((name) => make("span", name));
    li.append(rank, who, run, points);
    const row = { li, rank, who, run, points };
    rows.set(id, row);
    return row;
  }

  function fill({ li, rank, who, run, points }, p, i) {
    set(rank, String(i + 1).padStart(2, "0"));
    set(who, p.name);
    set(points, p.score.toLocaleString("en"));
    // How the trip going on now is doing, unless it is the best one already.
    set(run, p.state === "playing" && p.run < p.score ? String(p.run) : "");
    li.dataset.state = p.state;
    li.classList.toggle("mine", p.id === me?.id);
    const doing = p.state === "playing" ? `, flying now on ${p.run}` : STATES[p.state] ? `, ${STATES[p.state]}` : "";
    const label = `${p.name}${p.id === me?.id ? ", you" : ""}, ${p.score} today${doing}`;
    if (li.getAttribute("aria-label") !== label) li.setAttribute("aria-label", label);
  }

  function hint(li, way) {
    li.dataset.moved = way;
    clearTimeout(li.timer);
    li.timer = setTimeout(() => delete li.dataset.moved, 4000);
  }

  // One line of news under the list, and only the latest.
  let hush;
  const line = $("live-news");
  function tell(text) {
    set(line, text);
    line.dataset.on = "";
    clearTimeout(hush);
    hush = setTimeout(() => delete line.dataset.on, SAID);
  }

  function headlines(before, after, news = []) {
    const mine = (top) => top.findIndex((p) => p.id === me?.id);
    const [was, is] = [mine(before.top), mine(after.top)];
    if (me && was >= 0 && is > was) {
      const passer = after.top.slice(0, is).findLast((p) => before.top.findIndex((q) => q.id === p.id) > was || !before.top.some((q) => q.id === p.id));
      if (passer) return tell(`${passer.name} passed you`);
    }
    if (me && is >= 0 && (was < 0 || is < was) && after.top[is].score) return tell(is ? `You are ${place(is + 1)} today` : "You lead today");
    const [first] = after.top;
    if (first?.score && before.top[0] && first.id !== before.top[0].id && first.id !== me?.id) return tell(`${first.name} leads today`);
    const other = news.findLast((n) => n.id !== me?.id);
    if (other) tell(other.kind === "join" ? `${other.name} joined` : `${other.name} reached ${other.score}`);
  }

  // Open where there is room, unless the player has said otherwise.
  const toggle = $("live-toggle");
  const cramped = () => small.matches || (mode !== "title" && tall.matches) || (mode === "over" && short.matches);
  const shape = () => (cramped() ? "panel.small" : "panel.large");
  function fold() {
    const said = store.get(shape());
    const wide = said ? said === "open" : !cramped();
    panel.toggleAttribute("data-open", wide);
    toggle.setAttribute("aria-expanded", String(wide));
  }
  toggle.addEventListener("click", (event) => {
    if (event.detail) toggle.blur(); // give the space key back to the comet
    store.set(shape(), panel.hasAttribute("data-open") ? "closed" : "open");
    fold();
  });
  for (const query of [small, tall, short]) query.addEventListener("change", fold);
  fold();
  draw();

  // Where the glass is, looked up again only after it may have moved.
  let glass = null;
  const moved = () => (glass = null);
  new ResizeObserver(moved).observe(panel);
  addEventListener("resize", moved);

  return {
    set mode(value) {
      mode = value;
      fold();
      moved();
    },
    // The comet is here on the screen. The glass clears while it passes underneath,
    // so nobody has to guess when to let go.
    follow({ x, y }) {
      glass ??= panel.getBoundingClientRect();
      const under = mode === "play" && x > glass.left - 30 && x < glass.right + 30 && y > glass.top - 30 && y < glass.bottom + 30;
      if (under !== panel.hasAttribute("data-clear")) panel.toggleAttribute("data-clear", under);
    },
    set status(value) {
      status = value;
      // What was true a while ago isn't live any more.
      if (status === "offline" || status === "paused") {
        view = { here: 0, playing: 0, players: 0, top: [] };
        below = null;
      }
      draw();
    },
    set me(player) {
      me = player;
      if (!me) below = null;
      draw();
    },
    set rank(value) {
      below = value;
      draw();
    },
    show(next) {
      const before = view;
      view = next;
      if (before.day) headlines(before, next, next.news);
      draw();
    },
  };
}
