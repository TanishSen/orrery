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

// A planet on every corner, and the rest of the `n` spread along the longest sides. `inside`
// are planets off that line, `more` lines without planets, and `spare` is where the one goes
// that would leave the two halves of a figure uneven.
function outline(n, path, { inside = [], more = [], spare } = {}) {
  const extra = n - path.length - inside.length;
  const kept = spare && extra % 2 ? [...inside, spare] : inside;
  const sides = path.map((a, i) => [a, path[(i + 1) % path.length]]);
  const lengths = sides.map(measure);
  const parts = sides.map(() => 1);
  for (let left = n - path.length - kept.length; left > 0; left--) {
    let longest = 0;
    for (let i = 1; i < sides.length; i++) if (lengths[i] / parts[i] > lengths[longest] / parts[longest] + 1e-9) longest = i;
    parts[longest]++;
  }
  const line = [...path, path[0]];
  const points = sides.flatMap(([a, b], k) => list(parts[k], (i) => [mix(a[0], b[0], i / parts[k]), mix(a[1], b[1], i / parts[k])]));
  return { points: [...kept, ...points], strokes: [line, ...more], trace: line };
}

// Both halves of a figure, from the top round the right side to the bottom and back.
const halves = (top, right, bottom) => [top, ...right, bottom, ...mirror(right)];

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

function rocket(n) {
  const right = [[0.28, -0.62], [0.42, -0.2], [0.44, 0.24], [0.86, 0.54], [0.86, 0.98], [0.36, 0.62]];
  const flame = [[-0.2, 0.62], [0, 1], [0.2, 0.62]];
  return outline(n, halves([0, -1], right, [0, 0.62]), {
    inside: [[0, -0.3], flame[1]],
    more: [arc(0, TAU, 0.17, [0, -0.3]), flame],
    spare: [0, 0.16],
  });
}

// A maple leaf.
function leaf(n) {
  const right = [
    [0.22, -0.62], [0.42, -0.76], [0.28, -0.12], [0.74, -0.48], [0.78, -0.26], [1, -0.34],
    [0.9, -0.06], [0.99, 0.14], [0.56, 0.42], [0.58, 0.64],
  ];
  const veins = [[0, -1], [0.74, -0.48], [0.99, 0.14], [-0.74, -0.48], [-0.99, 0.14]].map((tip) => [[0, 0.56], tip.map((v, i) => (i ? mix(0.56, v, 0.7) : v * 0.7))]);
  return outline(n, halves([0, -1], right, [0, 0.56]), { inside: [[0, 0.78], [0, 1]], more: [...veins, [[0, 0.56], [0, 1]]], spare: [0, 0.1] });
}

// From above. Planets that are left over go round the edge of its shell.
function turtle(n) {
  const oval = ([x, y]) => [x * 0.62, y * 0.7 + 0.06];
  const count = n - 25;
  const rim = list(count, (i) => oval(at(up + ((i + 0.5) * TAU) / count)));
  const plates = list(6, (i) => oval(at(up + (i * TAU) / 6, 0.5)));
  const head = [[0.13, -0.8], [0, -1], [-0.13, -0.8]];
  const front = [[0.6, -0.56], [0.94, -0.7], [0.86, -0.36]];
  const back = [[0.62, 0.68], [0.82, 0.98], [0.46, 0.88]];
  const legs = [front, back].flatMap((leg) => [leg, leg.map(([x, y]) => [-x, y])]);
  const shell = arc(up, up + TAU).map(oval);
  const joined = (leg, from, to) => [oval(at(from)), ...leg, oval(at(to))];
  const [f, b] = [joined(front, -0.78, -0.42), joined(back, 0.72, 1.08)];
  const other = (line) => line.map(([x, y]) => [-x, y]);
  return {
    points: [oval([0, 0]), ...plates, ...head, ...legs.flat(), [0, 0.98], ...rim, ...list(2, (i) => [i ? 0.31 : -0.31, 0.06])],
    strokes: [shell, [...plates, plates[0]], ...plates.map((p, i) => [p, oval(at(up + (i * TAU) / 6))]), [oval(at(up + 0.24)), ...head, oval(at(up - 0.24))], f, b, other(f), other(b), [oval(at(-up)), [0, 0.98]]],
    trace: shell,
  };
}

function elephant(n) {
  const path = [
    [-0.44, -0.78], [-0.06, -0.86], [0.32, -0.82], [0.66, -0.62], [0.84, -0.24], [0.98, 0.3], [0.8, 0.16], [0.8, 0.88], [0.46, 0.88], [0.44, 0.4],
    [0.08, 0.42], [0.06, 0.88], [-0.28, 0.88], [-0.3, 0.28], [-0.52, 0.12], [-0.58, 0.48], [-0.72, 0.84], [-0.98, 0.7], [-0.84, 0.4], [-0.84, -0.06], [-0.76, -0.5],
  ];
  const ear = [[-0.34, -0.48], [-0.08, -0.46], [0.08, -0.14], [-0.08, 0.14], [-0.3, -0.04]];
  return outline(n, path, { inside: [[-0.58, -0.26], ...ear], more: [[...ear, ear[0]]] });
}

// Koch's curve: a triangle on the middle of each side of a triangle, and again on each of
// those sides.
function snowflake(n) {
  let line = list(4, (i) => at(up + (i * TAU) / 3));
  for (let round = 0; round < 2; round++) {
    line = line.slice(0, -1).flatMap(([ax, ay], i) => {
      const [u, v] = [(line[i + 1][0] - ax) / 3, (line[i + 1][1] - ay) / 3];
      return [[ax, ay], [ax + u, ay + v], [ax + 1.5 * u + v * Math.sin(TAU / 6), ay + 1.5 * v - u * Math.sin(TAU / 6)], [ax + 2 * u, ay + 2 * v]];
    });
    line.push(line[0]);
  }
  const rays = list(3, (i) => [at(up + (i * TAU) / 6), at(-up + (i * TAU) / 6)]);
  return { points: [...(n > 48 ? [[0, 0]] : []), ...line.slice(0, -1)], strokes: [line, ...rays], trace: line };
}

// A dome with a telescope looking out of it.
function observatory(n) {
  const [floor, foot] = [0.24, 0.96];
  const dome = (k, radius) => list(k + 1, (i) => at(Math.PI + (i * Math.PI) / k, radius)).map(([x, y]) => [x, y + floor]);
  const both = (points) => points.flatMap(([x, y]) => [[x, y], [-x, y]]);
  const tube = [[0.33, -0.23], [0.494, -0.52], [0.739, -0.81], [0.907, -0.67], [0.662, -0.378], [0.47, -0.09]];
  const [door, pane] = [[[0.15, foot], [0.15, 0.66]], [[0.4, 0.48], [0.64, 0.48], [0.64, 0.72], [0.4, 0.72]]];
  const wall = [[0.9, floor], [0.9, foot], [-0.9, foot], [-0.9, floor], [0.9, floor]];
  const points = [
    ...dome(10, 0.56), ...dome(6, 0.34), [0, floor], ...both([[0.17, floor], [0.73, floor], [0.9, floor], [0.9, 0.48], [0.9, 0.72], [0.9, foot]]),
    ...both([0.3375, 0.525, 0.7125].map((x) => [x, foot])), ...both(door), ...both(pane), ...tube.slice(1, 5), [0, 0.07], [0, 0.81],
  ];
  return {
    points: points.slice(0, n),
    strokes: [wall, dome(60, 0.56), dome(40, 0.34), tube, [...door, ...mirror(door)], [...pane, pane[0]], mirror([...pane, pane[0]])],
    trace: [...wall.slice(0, 4), ...dome(60, 0.56), wall[0]],
  };
}

// The pattern drawn on a doorstep: a flower in a star of two squares, in a ring of petals.
function rangoli(n) {
  const count = n - 25;
  const petal = (k) => list(41, (i) => at(up + ((k + 0.5 * Math.sin((i / 40) * TAU) * 0.62) * TAU) / 8, 0.36 * Math.sin((i / 40) * Math.PI)));
  const star = list(16, (i) => at(up + (i * TAU) / 16, i % 2 ? 0.52 : 0.68));
  const squares = [0, 1].map((k) => list(5, (i) => at(up + ((k + i * 2) * TAU) / 8, 0.68)));
  const rim = list(241, (i) => at(up + (i * TAU) / 240, 0.9 + 0.1 * Math.abs(Math.cos(((i / 240) * 16 * TAU) / 2))));
  const length = measure(rim);
  return {
    points: [[0, 0], ...list(8, (i) => at(up + ((i + 0.5) * TAU) / 8, 0.33)), ...star, ...list(count, (i) => along(rim, (i / count) * length))],
    strokes: [...list(8, (k) => petal(k + 0.5)), ...squares, rim],
    trace: rim,
  };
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
  [27, "Rocket", rocket],
  [30, "Sun", sun],
  [33, "Leaf", leaf],
  [36, "Turtle", turtle],
  [40, "Peacock", peacock],
  [43, "Elephant", elephant],
  [48, "Snowflake", snowflake],
  [50, "Lotus", lotus],
  [53, "Observatory", observatory],
  [56, "Rangoli", rangoli],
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
