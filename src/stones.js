// Polished stone, made from noise. Each stone is a map wrapped round a sphere.
// This file only makes numbers, so it can run in a worker or in a test.

export const WIDTH = 640;
export const HEIGHT = 320;

// `bands` stacks layers from pole to pole, `warp` folds them, `veins` and
// `flecks` run a second colour through the top. Some stones are split into cells:
//   eyes    rings round the middle of each cell: [cells, rings]
//   plates  straight stripes that change direction from cell to cell: [cells, stripes]
//   net     a second colour along the edges of the cells: [colour, cells, width]
//   play    patches of colour that shine through: [colours, cells, how much]
export const STONES = [
  { name: "Malachite", stops: ["#06251e", "#0e5a43", "#2f9a74", "#a5dcb9"], bands: 0.4, freq: 1.15, warp: 7 },
  { name: "Carnelian", stops: ["#4a130b", "#a2361a", "#dd6f33", "#f7bb82"], bands: 1.6, freq: 1.2, warp: 3.2 },
  { name: "Alabaster", stops: ["#cfc3b1", "#e9e1d2", "#f8f4ea"], bands: 0.5, freq: 1.4, warp: 1.6, veins: ["#8d7b69", 2.1, 0.035] },
  { name: "Amethyst", stops: ["#25104a", "#5b379b", "#9d7bd4", "#ead9fa"], bands: 1.1, freq: 1.3, warp: 3.6 },
  { name: "Tiger’s eye", stops: ["#241106", "#6d3b10", "#c08327", "#f3cf78"], bands: 5, freq: 0.9, warp: 2.6 },
  { name: "Rhodonite", stops: ["#a53f61", "#d2718f", "#efb0c0"], bands: 0.6, freq: 1.5, warp: 1.8, veins: ["#1d1117", 1.7, 0.045] },
  { name: "Turquoise", stops: ["#1d7f86", "#3fb3b0", "#8fdcd2"], bands: 0.4, freq: 1.3, warp: 1.6, veins: ["#4a3222", 2.4, 0.03] },
  { name: "Onyx", stops: ["#0c0f14", "#171b23", "#20262f", "#efe9dc"], bands: 2.2, freq: 0.8, warp: 1.5 },
  { name: "Lapis lazuli", stops: ["#101d5c", "#2143a8", "#4f77da"], bands: 0.5, freq: 1.8, warp: 1.9, veins: ["#d7dcec", 1.5, 0.02], flecks: ["#f0c869", 19, 0.8] },
  { name: "Agate", stops: ["#6e3322", "#c9805a", "#f3dfc4", "#8496a5", "#dfe6ea"], eyes: [0.85, 3.1], bands: 0, freq: 1.6, warp: 0.5 },
  { name: "Larimar", stops: ["#1f7fb4", "#58b8da", "#bfe8ee"], bands: 0.3, freq: 1.4, warp: 1.8, net: ["#f6fcfb", 2.5, 0.16] },
  { name: "Ocean jasper", stops: ["#e9dcb4", "#2c5f4c", "#d8b879", "#1c3f38"], eyes: [2.3, 1.9], bands: 0, freq: 1.8, warp: 0.35 },
  { name: "Amber", stops: ["#8a3a05", "#dc8412", "#f8b93a", "#ffe597"], bands: 0.3, freq: 0.9, warp: 1.7, flecks: ["#4a1c04", 13, 0.82] },
  { name: "Fluorite", stops: ["#1f7a6c", "#7fdcb8", "#d5f6e6", "#8c78d6"], bands: 2.1, freq: 0.9, warp: 0.9 },
  { name: "Labradorite", stops: ["#26313a", "#46565f", "#6c7d84"], bands: 1.4, freq: 1.9, warp: 2, play: [["#2f9bff", "#2fd6c8", "#2a74ee", "#f0bd52"], 2.1, 1.6], veins: ["#12181d", 2.6, 0.02] },
  { name: "Moonstone", stops: ["#7f9ad6", "#c3d3f0", "#f8fafd"], bands: 0.9, freq: 1, warp: 1.9, veins: ["#ffffff", 1.6, 0.03] },
  { name: "Meteorite", stops: ["#6a7078", "#989fa7", "#c9ced4"], plates: [2.9, 6.5], bands: 0, freq: 2, warp: 0.15, veins: ["#3a3f46", 1.9, 0.018] },
  { name: "Opal", stops: ["#d3dfe6", "#f3efee", "#dfeceb"], bands: 0.4, freq: 1.2, warp: 1.2, play: [["#ff6a5c", "#ffb63f", "#4fd888", "#33a9f5", "#a570f7"], 4.2, 1.5] },
  { name: "Sunstone", stops: ["#c1521a", "#f08c36", "#ffc27a"], bands: 0.5, freq: 1.1, warp: 1.5, flecks: ["#fff3c4", 36, 0.76] },
];

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const mix = (a, b, t) => a + (b - a) * t;
const smooth = (t) => t * t * (3 - 2 * t);
const ways = [[1, 1, 1], [1, -1, 1], [-1, 1, 1], [1, 1, -1]].map((way) => way.map((v) => v / Math.sqrt(3)));

function makeNoise(seed) {
  const table = new Uint8Array(512);
  for (let i = 0; i < 256; i++) table[i] = i;
  let a = seed * 7919 + 17;
  for (let i = 255; i > 0; i--) {
    a = (Math.imul(a, 1103515245) + 12345) & 0x7fffffff;
    const j = a % (i + 1);
    [table[i], table[j]] = [table[j], table[i]];
  }
  table.copyWithin(256, 0, 256);
  const at = (x, y, z) => table[table[table[x & 255] + (y & 255)] + (z & 255)] / 255;

  const noise = (x, y, z) => {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const iz = Math.floor(z);
    const u = smooth(x - ix);
    const v = smooth(y - iy);
    const w = smooth(z - iz);
    const near = mix(mix(at(ix, iy, iz), at(ix + 1, iy, iz), u), mix(at(ix, iy + 1, iz), at(ix + 1, iy + 1, iz), u), v);
    const far = mix(
      mix(at(ix, iy, iz + 1), at(ix + 1, iy, iz + 1), u),
      mix(at(ix, iy + 1, iz + 1), at(ix + 1, iy + 1, iz + 1), u),
      v,
    );
    return mix(near, far, w);
  };

  const layered = (x, y, z, octaves) => {
    let sum = 0;
    let size = 0.5;
    let total = 0;
    for (let i = 0; i < octaves; i++) {
      sum += noise(x, y, z) * size;
      total += size;
      size *= 0.5;
      x = x * 2.03 + 11.3;
      y = y * 2.03 + 5.7;
      z = z * 2.03 + 8.1;
    }
    return sum / total;
  };

  // Splits space into rounded cells. Says how far the nearest middle and the one
  // after it are, and gives the nearest cell a number of its own.
  const cell = (x, y, z) => {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const iz = Math.floor(z);
    let near = 9;
    let next = 9;
    let id = 0;
    for (let i = ix - 1; i <= ix + 1; i++) {
      for (let j = iy - 1; j <= iy + 1; j++) {
        for (let k = iz - 1; k <= iz + 1; k++) {
          const h = table[table[table[i & 255] + (j & 255)] + (k & 255)];
          const d = Math.hypot(i + table[h] / 255 - x, j + table[h + 85] / 255 - y, k + table[h + 170] / 255 - z);
          if (d < near) [next, near, id] = [near, d, h];
          else if (d < next) next = d;
        }
      }
    }
    return { near, next, id };
  };
  return { noise, layered, cell };
}

// The stone as rows of red, green, blue, going once round the sphere.
export function makeStone(index, width = WIDTH, height = HEIGHT) {
  const stone = STONES[index];
  const { noise, layered, cell } = makeNoise(index + 3);
  const stops = stone.stops.map(rgb);
  const vein = stone.veins && { color: rgb(stone.veins[0]), freq: stone.veins[1], width: stone.veins[2] };
  const fleck = stone.flecks && { color: rgb(stone.flecks[0]), freq: stone.flecks[1], from: stone.flecks[2] };
  const net = stone.net && { color: rgb(stone.net[0]), freq: stone.net[1], width: stone.net[2] };
  const play = stone.play && { colors: stone.play[0].map(rgb), freq: stone.play[1], much: stone.play[2] };
  const map = new Uint8ClampedArray(width * height * 3);

  for (let row = 0, i = 0; row < height; row++) {
    const lat = ((row + 0.5) / height - 0.5) * Math.PI;
    const y = Math.sin(lat);
    const flat = Math.cos(lat);
    for (let col = 0; col < width; col++, i += 3) {
      const lon = (col / width) * Math.PI * 2;
      const x = Math.cos(lon) * flat;
      const z = Math.sin(lon) * flat;

      const f = stone.freq;
      let field = y * stone.bands + layered(x * f + 9, y * f + 9, z * f + 9, 4) * stone.warp;
      if (stone.eyes) {
        const [freq, rings] = stone.eyes;
        field += cell(x * freq + 20, y * freq + 20, z * freq + 20).near * rings;
      }
      if (stone.plates) {
        const [freq, stripes] = stone.plates;
        const way = ways[cell(x * freq + 20, y * freq + 20, z * freq + 20).id % ways.length];
        field += (x * way[0] + y * way[1] + z * way[2]) * stripes;
      }
      const t = (0.5 - 0.5 * Math.cos(field * Math.PI * 2)) * (stops.length - 1);
      const lower = Math.min(stops.length - 2, Math.floor(t));
      const part = smooth(t - lower);
      const grain = 0.94 + noise(x * 26 + 40, y * 26 + 40, z * 26 + 40) * 0.12;
      let r = mix(stops[lower][0], stops[lower + 1][0], part) * grain;
      let g = mix(stops[lower][1], stops[lower + 1][1], part) * grain;
      let b = mix(stops[lower][2], stops[lower + 1][2], part) * grain;

      if (play) {
        const { near, next, id } = cell(x * play.freq + 30, y * play.freq + 30, z * play.freq + 30);
        const [red, green, blue] = play.colors[id % play.colors.length];
        const glow = smooth(Math.min(1, (next - near) * 2.4)) * Math.min(1, smooth(noise(x * 2.3 + 70, y * 2.3 + 70, z * 2.3 + 70)) * play.much);
        r = mix(r, red, glow);
        g = mix(g, green, glow);
        b = mix(b, blue, glow);
      }
      if (net) {
        const { near, next } = cell(x * net.freq + 50, y * net.freq + 50, z * net.freq + 50);
        const k = next - near < net.width ? smooth(1 - (next - near) / net.width) * 0.8 : 0;
        r = mix(r, net.color[0], k);
        g = mix(g, net.color[1], k);
        b = mix(b, net.color[2], k);
      }
      if (vein) {
        const v = Math.abs(layered(x * vein.freq + 60, y * vein.freq + 60, z * vein.freq + 60, 4) - 0.5);
        const k = v < vein.width ? smooth(1 - v / vein.width) * 0.85 : 0;
        r = mix(r, vein.color[0], k);
        g = mix(g, vein.color[1], k);
        b = mix(b, vein.color[2], k);
      }
      if (fleck) {
        const s = noise(x * fleck.freq + 90, y * fleck.freq + 90, z * fleck.freq + 90);
        const k = s > fleck.from ? Math.min(1, (s - fleck.from) * 9) : 0;
        r = mix(r, fleck.color[0], k);
        g = mix(g, fleck.color[1], k);
        b = mix(b, fleck.color[2], k);
      }
      map[i] = r;
      map[i + 1] = g;
      map[i + 2] = b;
    }
  }
  return map;
}
