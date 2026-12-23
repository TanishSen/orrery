// What a run's planets settle into once the comet is lost: one figure for each
// number of planets. Every figure fits a box from -1 to 1, with y pointing down.
//
//   points   where each planet goes, one for every planet visited
//   strokes  the lines that join them, as lists of [x, y]
//   trace    the way the comet runs round the finished figure
//   orbits   only for the last one, whose planets keep turning: [radius, rate]

const TAU = Math.PI * 2;
export const MOST = 25; // a longer trip keeps its last 25 planets

const mirror = (points) => points.map(([x, y]) => [-x, y]).reverse();
const at = (angle, radius = 1) => [Math.cos(angle) * radius, Math.sin(angle) * radius];
const up = -Math.PI / 2;
const mod = (a, n) => ((a % n) + n) % n;

// A figure drawn from corner to corner. `lines` are lists of point numbers.
function corners(points, lines, trace = lines[0]) {
  const path = (list) => list.map((i) => points[i]);
  return { points, strokes: lines.map(path), trace: path(trace) };
}

const ring = (n) => [...Array(n).keys(), 0];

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

function heart(n) {
  const drawn = curve(n, (t) => {
    const a = Math.PI + t * TAU;
    const y = 13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a);
    return [16 * Math.sin(a) ** 3, -y];
  });
  if (n % 2 === 0) return drawn;
  // An odd number leaves the notch empty, with a planet well to each side of it.
  const [line] = drawn.strokes;
  const length = measure(line);
  const pairs = (n - 1) / 2;
  const gap = length / 2 / (pairs + 0.8);
  drawn.points = [];
  for (let i = -pairs; i <= pairs; i++) drawn.points.push(along(line, mod(i * gap, length)));
  return drawn;
}

// Five round petals with a planet in the middle. Each petal holds three planets,
// and the ones that hold a fourth are chosen to keep both sides alike.
function flower(n) {
  const drawn = curve(n, (t) => at(up + (t - 0.1) * TAU, 0.42 + 0.58 * Math.abs(Math.cos(2.5 * (t - 0.1) * TAU)) ** 0.8));
  const [line] = drawn.strokes;
  const petal = measure(line) / 5;
  const fuller = [[], [0], [2, 3], [0, 2, 3]][n - 16];
  drawn.points = [[0, 0.03]];
  for (let i = 0; i < 5; i++) {
    const count = fuller.includes(i) ? 4 : 3;
    for (let k = 0; k < count; k++) drawn.points.push(along(line, (i + (k + 0.9) / (count + 0.8)) * petal));
  }
  return drawn;
}

function shell(n) {
  return curve(n, (t) => at(up - t * TAU * 2.2, 0.16 + 0.84 * t ** 0.85), { closed: false });
}

function orrery() {
  const orbits = [[0, 0]];
  const points = [[0, 0]];
  const strokes = [];
  for (const [count, radius, rate] of [[5, 0.38, 0.22], [8, 0.69, -0.13], [11, 1, 0.08]]) {
    for (let i = 0; i < count; i++) {
      points.push(at(up + (i * TAU) / count, radius));
      orbits.push([radius, rate]);
    }
    strokes.push(Array.from({ length: 181 }, (_, i) => at(up + (i * TAU) / 180, radius)));
  }
  return { points, strokes, trace: strokes[2], orbits };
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
  [16, "Flower", flower],
  [20, "Shell", shell],
  [MOST, "Orrery", orrery],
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
