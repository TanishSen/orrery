// Polished stone, made from noise. Each stone is a map wrapped round a sphere.
// This file only makes numbers, so it can run in a worker or in a test.

export const WIDTH = 640;
export const HEIGHT = 320;

// `bands` stacks layers from pole to pole, `warp` folds them, `veins` and
// `flecks` run a second colour through the top.
export const STONES = [
  { name: "Malachite", stops: ["#06251e", "#0e5a43", "#2f9a74", "#a5dcb9"], bands: 0.4, freq: 1.15, warp: 7 },
  { name: "Carnelian", stops: ["#4a130b", "#a2361a", "#dd6f33", "#f7bb82"], bands: 1.6, freq: 1.2, warp: 3.2 },
  { name: "Alabaster", stops: ["#cfc3b1", "#e9e1d2", "#f8f4ea"], bands: 0.5, freq: 1.4, warp: 1.6, veins: ["#8d7b69", 2.1, 0.035] },
  { name: "Amethyst", stops: ["#25104a", "#5b379b", "#9d7bd4", "#ead9fa"], bands: 1.1, freq: 1.3, warp: 3.6 },
  { name: "Tiger’s eye", stops: ["#241106", "#6d3b10", "#c08327", "#f3cf78"], bands: 5, freq: 0.9, warp: 2.6 },
  { name: "Rhodonite", stops: ["#a53f61", "#d2718f", "#efb0c0"], bands: 0.6, freq: 1.5, warp: 1.8, veins: ["#1d1117", 1.7, 0.045] },
  { name: "Turquoise", stops: ["#1d7f86", "#3fb3b0", "#8fdcd2"], bands: 0.4, freq: 1.3, warp: 1.6, veins: ["#4a3222", 2.4, 0.03] },
  { name: "Onyx", stops: ["#0c0f14", "#171b23", "#20262f", "#efe9dc"], bands: 2.2, freq: 0.8, warp: 1.5 },
  { name: "Lapis lazuli", stops: ["#101d5c", "#2143a8", "#4f77da"], bands: 0.5, freq: 1.8, warp: 1.9, veins: ["#d7dcec", 1.5, 0.02], flecks: "#f0c869" },
];

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const mix = (a, b, t) => a + (b - a) * t;
const smooth = (t) => t * t * (3 - 2 * t);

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
  return { noise, layered };
}

// The stone as rows of red, green, blue, going once round the sphere.
export function makeStone(index, width = WIDTH, height = HEIGHT) {
  const stone = STONES[index];
  const { noise, layered } = makeNoise(index + 3);
  const stops = stone.stops.map(rgb);
  const vein = stone.veins && { color: rgb(stone.veins[0]), freq: stone.veins[1], width: stone.veins[2] };
  const fleck = stone.flecks && rgb(stone.flecks);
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
      const field = y * stone.bands + layered(x * f + 9, y * f + 9, z * f + 9, 4) * stone.warp;
      const t = (0.5 - 0.5 * Math.cos(field * Math.PI * 2)) * (stops.length - 1);
      const lower = Math.min(stops.length - 2, Math.floor(t));
      const part = smooth(t - lower);
      const grain = 0.94 + noise(x * 26 + 40, y * 26 + 40, z * 26 + 40) * 0.12;
      let r = mix(stops[lower][0], stops[lower + 1][0], part) * grain;
      let g = mix(stops[lower][1], stops[lower + 1][1], part) * grain;
      let b = mix(stops[lower][2], stops[lower + 1][2], part) * grain;

      if (vein) {
        const v = Math.abs(layered(x * vein.freq + 60, y * vein.freq + 60, z * vein.freq + 60, 4) - 0.5);
        const k = v < vein.width ? smooth(1 - v / vein.width) * 0.85 : 0;
        r = mix(r, vein.color[0], k);
        g = mix(g, vein.color[1], k);
        b = mix(b, vein.color[2], k);
      }
      if (fleck) {
        const s = noise(x * 19 + 90, y * 19 + 90, z * 19 + 90);
        const k = s > 0.8 ? Math.min(1, (s - 0.8) * 9) : 0;
        r = mix(r, fleck[0], k);
        g = mix(g, fleck[1], k);
        b = mix(b, fleck[2], k);
      }
      map[i] = r;
      map[i + 1] = g;
      map[i + 2] = b;
    }
  }
  return map;
}
