// What a run's planets settle into once the comet is lost: one figure for each
// number of planets. Every figure fits a box from -1 to 1, with y pointing down.
//
//   points   where each planet goes, one for every planet visited
//   strokes  the lines that join them, as lists of [x, y]
//   trace    the way the comet runs round the finished figure
//   orbits   for planets that keep turning round the middle: [radius, rate], or
//            [0, 0] for one that stays
//   spin     how fast the whole figure turns, lines and all

const TAU = Math.PI * 2;
export const MOST = 60; // a longer trip keeps its last 60 planets

const mirror = (points) => points.map(([x, y]) => [-x, y]).reverse();
const at = (angle, radius = 1) => [Math.cos(angle) * radius, Math.sin(angle) * radius];
const up = -Math.PI / 2;
const mod = (a, n) => ((a % n) + n) % n;
const mix = (a, b, t) => a + (b - a) * t;

// A figure drawn from corner to corner. `lines` are lists of point numbers.
function corners(points, lines, trace = lines[0]) {
  const path = (list) => list.map((i) => points[i]);
  return { points, strokes: lines.map(path), trace: path(trace) };
}

const ring = (n) => [...Array(n).keys(), 0];
const list = (n, make) => Array.from({ length: n }, (_, i) => make(i));

// A round line from one angle to another, smooth enough to look like one.
const arc = (from, to, radius = 1, [x, y] = [0, 0]) =>
  list(121, (i) => at(from + ((to - from) * i) / 120, radius)).map(([u, v]) => [u + x, v + y]);

// A figure drawn as one curve, with `n` planets spread evenly along it.
function curve(n, f, { closed = true, from = 0 } = {}) {
  const line = [];
  for (let i = 0; i <= 720; i++) line.push(f(i / 720));
  const xs = line.map((p) => p[0]);
  const ys = line.map((p) => p[1]);
  const middle = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
  const half = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) / 2;
  const fitted = line.map(([x, y]) => [(x - middle[0]) / half, (y - middle[1]) / half]);
  const length = measure(fitted);
  const points = [];
  for (let i = 0; i < n; i++) points.push(along(fitted, ((i + from) / (closed ? n : n - 1)) * length));
  return { points, strokes: [fitted], trace: closed ? fitted : [...fitted, ...fitted.slice(0, -1).reverse()] };
}

export function measure(line) {
  let sum = 0;
  for (let i = 1; i < line.length; i++) sum += Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]);
  return sum;
}

// The point `distance` along a line.
export function along(line, distance) {
  for (let i = 1; i < line.length; i++) {
    const [ax, ay] = line[i - 1];
    const [bx, by] = line[i];
    const gap = Math.hypot(bx - ax, by - ay);
    if (distance <= gap && gap) return [ax + ((bx - ax) * distance) / gap, ay + ((by - ay) * distance) / gap];
    distance -= gap;
  }
  return line.at(-1).slice();
}

function butterfly() {
  const wing = [[0.98, -0.86], [0.7, 0.04], [0.6, 0.86]];
  const points = [[0, -0.42], ...wing, [0, 0.62], ...mirror(wing), [0, 0.1]];
  return corners(points, [ring(8), [0, 8, 4], [2, 8, 6]]);
}

function fish() {
  const back = [[-0.98, 0], [-0.5, -0.5], [0.08, -0.46]];
  const belly = [[0.08, 0.46], [-0.5, 0.5]];
  return corners([...back, [0.52, 0], [0.98, -0.5], [0.98, 0.5], ...belly], [[0, 1, 2, 3, 4, 5, 3, 6, 7, 0]]);
}

function crown() {
  const left = [[-0.84, 0.66], [-1, -0.42], [-0.46, 0.08]];
  return corners([...left, [0, -0.72], ...mirror(left)], [ring(7)]);
}

function star() {
  const points = Array.from({ length: 10 }, (_, i) => at(up + (i * TAU) / 10, i % 2 ? 0.44 : 1));
  return corners(points, [ring(10)]);
}

// Two arcs that meet at the horns.
function moon() {
  const horn = Math.PI / 3;
  const back = Array.from({ length: 7 }, (_, i) => at(-horn - (i * (TAU - 2 * horn)) / 6));
  const middle = 0.516;
  const reach = Math.hypot(0.5 - middle, Math.sin(horn));
  const inside = (t) => at(Math.PI * (0.5 + t), reach).map((v, i) => (i ? v : v + middle));
  const front = [1, 2, 3, 4].map((i) => inside(i / 5));
  const shift = ([x, y]) => [x + 0.25, y];
  const outline = [];
  for (let i = 0; i <= 90; i++) outline.push(at(-horn - (i * (TAU - 2 * horn)) / 90));
  for (let i = 1; i <= 60; i++) outline.push(inside(i / 60));
  outline.push(outline[0]);
  const line = outline.map(shift);
  return { points: [...back, ...front].map(shift), strokes: [line], trace: line };
}

function circleOf(n) {
  return curve(n, (t) => at(up + t * TAU));
}

// Runs once round a heart, from its tip.
function heartLine(t) {
  const a = Math.PI + t * TAU;
  return [16 * Math.sin(a) ** 3, -(13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a))];
}

// The notch is left empty, with a planet well to each side of it.
function heart(n) {
  const drawn = curve(n, heartLine);
  const [line] = drawn.strokes;
  const length = measure(line);
  const pairs = (n - 1) / 2;
  const gap = length / 2 / (pairs + 0.8);
  drawn.points = list(n, (i) => along(line, mod((i - pairs) * gap, length)));
  return drawn;
}

// A round handle, a stem and two teeth.
function key() {
  const bow = [0, -0.58];
  const handle = list(8, (i) => at(-up + (i * TAU) / 8, 0.41)).map(([x, y]) => [x, y + bow[1]]);
  const points = [...handle, [0, 0.11], [0, 0.41], [0, 0.71], [0, 1], [0.35, 0.71], [0.35, 1]];
  const strokes = [arc(-up, -up + TAU, 0.41, bow), ...[[0, 8, 9, 10, 11], [10, 12], [11, 13]].map((line) => line.map((i) => points[i]))];
  return { points, strokes, trace: [...strokes[0], points[11], points[13], points[11], points[0]] };
}

function anchor() {
  const left = [[-0.36, -0.58], [-0.72, -0.58], [-0.92, 0.12], [-0.76, 0.52], [-0.4, 0.82]];
  const points = [[0, -1], [0, -0.58], [0, -0.08], [0, 0.42], [0, 0.94], ...left, ...mirror(left).reverse()];
  return corners(points, [[0, 1, 2, 3, 4], [6, 5, 1, 10, 11], [7, 8, 9, 4, 14, 13, 12]], [0, 4, 9, 8, 7, 8, 9, 4, 14, 13, 12, 13, 14, 4, 0]);
}

// Five round petals with three planets each, and one in the middle.
function flower(n) {
  const drawn = curve(n, (t) => at(up + (t - 0.1) * TAU, 0.42 + 0.58 * Math.abs(Math.cos(2.5 * (t - 0.1) * TAU)) ** 0.8));
  const [line] = drawn.strokes;
  const petal = measure(line) / 5;
  drawn.points = [[0, 0.03], ...list(15, (i) => along(line, (Math.floor(i / 3) + ((i % 3) + 0.9) / 3.8) * petal))];
  return drawn;
}

function whale() {
  const back = [[-0.98, 0.24], [-0.84, -0.14], [-0.48, -0.34], [-0.06, -0.3], [0.32, -0.1]];
  const tail = [[0.64, -0.24], [0.56, -0.62], [0.82, -0.48], [1, -0.78], [0.94, -0.12]];
  const belly = [[0.7, 0.32], [0.34, 0.58], [-0.12, 0.68], [-0.6, 0.6]];
  const spout = [[-0.48, -0.68], [-0.74, -0.92], [-0.22, -0.92]];
  return corners([...back, ...tail, ...belly, ...spout], [ring(14), [2, 14, 15], [14, 16]], ring(14));
}

// Four hearts of four planets, one where they meet, and a stem.
function clover() {
  const middle = [0, -0.14];
  const line = list(121, (i) => heartLine(i / 120));
  const [, tip] = line[0];
  const leaves = [1, 3, 5, 7].map((way) => {
    const a = (way * Math.PI) / 4;
    return line.map(([x, y]) => {
      const [u, v] = [x * 0.0235, (tip - y) * 0.0275 + 0.03];
      return [v * Math.cos(a) - u * Math.sin(a) + middle[0], v * Math.sin(a) + u * Math.cos(a) + middle[1]];
    });
  });
  const length = measure(leaves[0]);
  const stem = list(41, (i) => [0.3 * (i / 40) ** 2, mix(middle[1], 1, i / 40)]);
  const points = [middle, ...leaves.flatMap((leaf) => [0.29, 0.42, 0.58, 0.71].map((t) => along(leaf, t * length))), stem.at(-1)];
  return { points, strokes: [...leaves, stem], trace: leaves.flat() };
}

// A cell round each planet.
function honeycomb() {
  const gap = 0.4;
  const points = [];
  for (let row = -2; row <= 2; row++) {
    const count = 5 - Math.abs(row);
    for (let i = 0; i < count; i++) points.push([(i - (count - 1) / 2) * gap, row * gap * Math.sin(TAU / 6)]);
  }
  const cell = ([x, y]) => list(7, (i) => at(up + (i * TAU) / 6, gap / Math.sqrt(3))).map(([u, v]) => [x + u, y + v]);
  const around = [0, 1, 2, 6, 11, 15, 18, 17, 16, 12, 7, 3, 0];
  return { points, strokes: points.map(cell), trace: around.map((i) => points[i]) };
}

function shell(n) {
  return curve(n, (t) => at(up - t * TAU * 2.2, 0.16 + 0.84 * t ** 0.85), { closed: false });
}

// Six rows, each with one planet more than the row above it.
function pyramid() {
  const gap = 0.396;
  const row = (k) => list(k + 1, (i) => [(i - k / 2) * gap, (k - 2.5) * gap * Math.sin(TAU / 6)]);
  const rows = list(6, row);
  const sides = [1, 2, 3, 4, 5].flatMap((k) => [
    rows[k],
    list(k + 1, (i) => rows[5 - k + i][i]), // down to the right
    list(k + 1, (i) => rows[5 - k + i][5 - k]), // down to the left
  ]);
  return { points: rows.flat(), strokes: sides, trace: [rows[0][0], rows[5][5], rows[5][0], rows[0][0]] };
}

function dragonfly() {
  const body = [-0.96, -0.6, -0.25, 0.15, 0.55, 0.95].map((y) => [0, y]);
  const wings = [[0.32, -0.78], [0.68, -0.92], [1, -0.72], [0.62, -0.48], [0.4, -0.18], [0.78, -0.12], [0.96, 0.18], [0.56, 0.18]];
  const points = [...body, ...wings, ...wings.map(([x, y]) => [-x, y])];
  const right = [[1, 6, 7, 8, 9, 1], [2, 10, 11, 12, 13, 2]];
  const lines = [[0, 1, 2, 3, 4, 5], ...right, ...right.map((line) => line.map((i) => (i > 5 ? i + 8 : i)))];
  return corners(points, lines, [1, 6, 7, 8, 9, 1, 2, 10, 11, 12, 13, 2, 5, 2, 21, 20, 19, 18, 2, 1, 17, 16, 15, 14, 1]);
}

function owl() {
  const middle = [[0, -0.62], [0, -0.16], [0, 0.22], [0, 0.58], [0, 0.93]];
  const side = [[0.52, -1], [0.7, -0.6], [0.8, -0.18], [0.76, 0.26], [0.56, 0.68], [0.27, 1], [0.29, -0.42], [0.37, 0.03], [0.36, 0.42]];
  const points = [...middle, ...side, ...side.map(([x, y]) => [-x, y])];
  const right = [[0, 5, 6, 7, 8, 9, 10, 4], [0, 11, 1], [7, 12, 2], [8, 13, 3]];
  const left = right.map((line) => line.map((i) => (i > 4 ? i + 9 : i)));
  return corners(points, [...right, ...left], [...right[0], ...left[0].slice().reverse()]);
}

// Four long points, four short ones, and a circle behind them.
function compass() {
  const tips = list(8, (i) => at(up + (i * TAU) / 8, i % 2 ? 0.62 : 1));
  const between = (radius) => list(8, (i) => at(up + ((i + 0.5) * TAU) / 8, radius));
  const star = tips.flatMap((tip, i) => [tip, between(0.33)[i]]);
  return { points: [...star, ...between(0.8)], strokes: [[...star, star[0]], arc(up, up + TAU, 0.8)], trace: [...star, star[0]] };
}

// Planets past the 25th join the outer orbit.
function orrery(n) {
  const orbits = [[0, 0]];
  const points = [[0, 0]];
  const strokes = [];
  for (const [count, radius, rate] of [[5, 0.38, 0.22], [8, 0.69, -0.13], [n - 14, 1, 0.08]]) {
    for (let i = 0; i < count; i++) {
      points.push(at(up + (i * TAU) / count, radius));
      orbits.push([radius, rate]);
    }
    strokes.push(Array.from({ length: 181 }, (_, i) => at(up + (i * TAU) / 180, radius)));
  }
  return { points, strokes, trace: strokes[2], orbits };
}

// Rays round a disc. The planets on the disc keep turning.
function sun(n) {
  const rays = n < 34 ? 11 : n < 38 ? 13 : 15;
  const disc = n - 2 * rays;
  const edge = list(2 * rays, (i) => at(up + (i * Math.PI) / rays, i % 2 ? 0.7 : 1));
  const round = arc(up, up + TAU, 0.4);
  return {
    points: [...list(disc, (i) => at(up + (i * TAU) / disc, 0.4)), ...edge],
    strokes: [round, [...edge, edge[0]]],
    trace: [...edge, edge[0]],
    orbits: list(n, (i) => (i < disc ? [0.4, 0.14] : [0, 0])),
  };
}

// A bird with three rows of feathers opened behind it.
function peacock(n) {
  const tail = [0, 0.3];
  const body = [[0, 0], tail, [0, 0.61], [0, 0.94]];
  const rows = [[0.5, 1.62], [0.75, 1.74], [1, 1.84]].map(([radius, open]) => arc(up - open, up + open, radius, tail));
  const lengths = rows.map(measure);
  const share = (k) => Math.round(((n - 4) * lengths[k]) / (lengths[0] + lengths[1] + lengths[2]));
  const counts = [share(0), share(1), n - 4 - share(0) - share(1)];
  const feathers = rows.flatMap((row, k) => list(counts[k], (i) => along(row, (i / (counts[k] - 1)) * lengths[k])));
  const quills = list(11, (i) => [0.5, 1].map((radius) => at(up + (i - 5) * 0.34, radius)).map(([x, y]) => [x, y + tail[1]]));
  const side = list(41, (i) => [0.19 * Math.sin((i / 40) * Math.PI) * (0.55 + 0.45 * (i / 40)), mix(-0.06, 0.94, i / 40)]);
  const outline = [...side, ...mirror(side)];
  const crest = [-0.5, 0, 0.5].map((lean) => [body[0], at(up + lean, 0.15)]);
  return { points: [...body, ...feathers], strokes: [outline, ...crest, ...rows, ...quills], trace: [...rows[2], ...rows[2].slice().reverse()] };
}

// Three rounds of pointed petals, one inside the other.
function lotus(n) {
  const petals = (t) => {
    const across = Math.abs(mod(t * 8 + 0.5, 1) - 0.5) * 2; // 0 at a tip, 1 between two
    return at(up + t * TAU, 0.76 + 0.24 * Math.sqrt(1 - across));
  };
  const middle = n < 56 ? 16 : 20;
  const rounds = [[n - 9 - middle, 1], [middle, 0.64], [8, 0.3]].map(([count, size]) => {
    const round = (parts, steps) => list(steps, (i) => petals(i / parts).map((v) => v * size));
    return { points: round(count, count), line: round(240, 241) };
  });
  return { points: [[0, 0], ...rounds.flatMap((r) => r.points)], strokes: rounds.map((r) => r.line), trace: rounds[0].line };
}

// Four arms round a bright middle, and all of it turns.
function galaxy() {
  const [inside, wound] = [0.33, TAU * 0.5];
  const arms = list(4, (k) => list(121, (i) => at(up + (k * TAU) / 4 + (i / 120) * wound, mix(inside, 1, (i / 120) ** 0.9))));
  const length = measure(arms[0]);
  const core = list(4, (k) => at(up + ((k + 0.5) * TAU) / 4, 0.14));
  const rim = arc(up + wound, up + wound + TAU / 4);
  return {
    points: [...core, ...arms.flatMap((line) => list(14, (i) => along(line, (i / 13) * length)))],
    strokes: [arc(up, up + TAU, 0.14), ...arms],
    trace: [...arms[0], ...rim, ...arms[1].slice().reverse(), ...arc(up + TAU / 4, up, inside)],
    spin: 0.05,
  };
}

const FIGURES = [
  [1, "Spark", () => ({ points: [[0, 0]], strokes: [], trace: Array.from({ length: 121 }, (_, i) => at((i * TAU) / 120, 0.5)) })],
  [2, "Pair", () => corners([[-0.7, 0.3], [0.7, -0.3]], [[0, 1]], [0, 1, 0])],
  [3, "Triangle", () => corners([[0, -0.82], [0.92, 0.72], [-0.92, 0.72]], [ring(3)])],
  [4, "Kite", () => corners([[0, -1], [0.64, -0.3], [0, 1], [-0.64, -0.3]], [ring(4), [0, 2], [1, 3]])],
  [5, "Hourglass", () => corners([[-0.62, -0.94], [0.62, -0.94], [0, 0], [-0.62, 0.94], [0.62, 0.94]], [[0, 1, 2, 3, 4, 2, 0]])],
  [6, "Boat", () => corners([[0, -1], [0.98, 0.32], [0.52, 0.86], [-0.52, 0.86], [-0.98, 0.32], [0, 0.32]], [[5, 0, 1, 2, 3, 4, 5], [5, 1]])],
  [7, "Crown", crown],
  [8, "Fish", fish],
  [9, "Butterfly", butterfly],
  [10, "Star", star],
  [11, "Moon", moon],
  [12, "Circle", () => circleOf(12)],
  [13, "Heart", heart],
  [14, "Key", key],
  [15, "Anchor", anchor],
  [16, "Flower", flower],
  [17, "Whale", whale],
  [18, "Clover", clover],
  [19, "Honeycomb", honeycomb],
  [20, "Shell", shell],
  [21, "Pyramid", pyramid],
  [22, "Dragonfly", dragonfly],
  [23, "Owl", owl],
  [24, "Compass", compass],
  [25, "Orrery", orrery],
  [30, "Sun", sun],
  [40, "Peacock", peacock],
  [50, "Lotus", lotus],
  [MOST, "Galaxy", galaxy],
];

// The figure for a trip that visited `planets` planets.
export function figure(planets) {
  const count = Math.min(MOST, Math.max(1, planets));
  const [, name, draw] = FIGURES.findLast(([from]) => from <= count);
  return { name, ...draw(count) };
}

// The next one to try for, or null after the last.
export function nextFigure(planets) {
  const next = FIGURES.find(([from]) => from > planets);
  return next ? { name: next[1], more: next[0] - planets } : null;
}
