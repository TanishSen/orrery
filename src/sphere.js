// Turns a stone's map into a lit, turning sphere. The slow sums (which part of
// the map each pixel sees, and how the light falls on it) are done once, so each
// frame only has to look colours up.

import { HEIGHT, STONES, WIDTH, makeStone } from "./stones.js";

const maps = new Map();
let worker;

// Makes the stones off the main thread, so the page never stutters.
export function loadStones() {
  try {
    worker = new Worker(new URL("./stones.worker.js", import.meta.url), { type: "module" });
    worker.onmessage = ({ data }) => maps.set(data.index, data.map);
    worker.onerror = makeHere;
    for (let i = 0; i < STONES.length; i++) worker.postMessage(i);
  } catch {
    makeHere();
  }
}

function makeHere() {
  const missing = STONES.findIndex((_, i) => !maps.has(i));
  if (missing < 0) return;
  maps.set(missing, makeStone(missing));
  setTimeout(makeHere, 30);
}

const LIGHT = unit([-0.52, -0.6, 0.61]);
const HALF = unit([LIGHT[0], LIGHT[1], LIGHT[2] + 1]);

function unit(v) {
  const length = Math.hypot(...v);
  return v.map((n) => n / length);
}

export class Sphere {
  constructor(stone, radius, tilt) {
    this.stone = stone;
    this.radius = radius;
    const size = (this.size = Math.ceil(radius) * 2 + 2);
    this.canvas = document.createElement("canvas");
    this.canvas.width = this.canvas.height = size;
    this.ctx = this.canvas.getContext("2d");
    this.image = this.ctx.createImageData(size, size);
    this.ready = false;

    const count = size * size;
    this.pixels = new Uint32Array(count);
    this.row = new Uint32Array(count);
    this.col = new Float32Array(count);
    this.lit = new Float32Array(count);
    this.shine = new Float32Array(count);
    this.rim = new Float32Array(count);
    let used = 0;
    const cos = Math.cos(tilt);
    const sin = Math.sin(tilt);
    for (let py = 0; py < size; py++) {
      for (let px = 0; px < size; px++) {
        const x = (px + 0.5 - size / 2) / radius;
        const y = (py + 0.5 - size / 2) / radius;
        const d = Math.hypot(x, y);
        const edge = Math.min(1, Math.max(0, (1 - d) * radius + 0.5));
        if (!edge) continue;
        const z = Math.sqrt(Math.max(0, 1 - d * d));
        const lat = Math.asin(Math.max(-1, Math.min(1, y * cos - x * sin)));
        const lon = Math.atan2(x * cos + y * sin, z);
        this.pixels[used] = (py * size + px) * 4;
        this.row[used] = Math.min(HEIGHT - 1, Math.floor((lat / Math.PI + 0.5) * HEIGHT)) * WIDTH;
        this.col[used] = (lon / (Math.PI * 2) + 1) * WIDTH;
        this.lit[used] = Math.max(0, x * LIGHT[0] + y * LIGHT[1] + z * LIGHT[2]);
        const gloss = Math.max(0, x * HALF[0] + y * HALF[1] + z * HALF[2]);
        this.shine[used] = 190 * gloss ** 90 + 34 * gloss ** 9;
        this.rim[used] = 70 * (1 - z) ** 3.2;
        this.image.data[(py * size + px) * 4 + 3] = edge * 255;
        used++;
      }
    }
    this.used = used;
  }

  // Keep the picture and free everything needed to turn it.
  settle() {
    if (this.ready) this.pixels = this.row = this.col = this.lit = this.shine = this.rim = this.image = null;
  }

  // `spin` is in whole turns. `rim` is the light of the sky behind.
  draw(spin, [red, green, blue]) {
    const map = maps.get(this.stone);
    if (!map || !this.image) return false;
    const { pixels, row, col, lit, shine, rim, used } = this;
    const out = this.image.data;
    const shift = (((spin % 1) + 1) % 1) * WIDTH;
    for (let i = 0; i < used; i++) {
      const u = col[i] + shift;
      const whole = Math.floor(u);
      const part = u - whole;
      const a = (row[i] + (whole % WIDTH)) * 3;
      const b = (row[i] + ((whole + 1) % WIDTH)) * 3;
      const l = lit[i];
      const s = shine[i];
      const e = rim[i];
      const o = pixels[i];
      // Warm light from the upper left, with a little color from the sky behind.
      out[o] = (map[a] + (map[b] - map[a]) * part) * (l * 1.06 + 0.07) + s + e * red;
      out[o + 1] = (map[a + 1] + (map[b + 1] - map[a + 1]) * part) * (l + 0.11) + s * 0.96 + e * green;
      out[o + 2] = (map[a + 2] + (map[b + 2] - map[a + 2]) * part) * (l * 0.93 + 0.18) + s * 0.86 + e * blue;
    }
    this.ctx.putImageData(this.image, 0, 0);
    this.ready = true;
    return true;
  }
}
