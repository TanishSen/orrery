// Draws assets/preview.svg, the moving picture for READMEs. GitHub shows SVG
// files as images, so everything here has to move with CSS alone.
//
//   npm run preview

import { writeFileSync } from "node:fs";
import { chromium } from "@playwright/test";
import { STONES, makeStone } from "../src/stones.js";
import lettering from "./lettering.json" with { type: "json" };

const TAU = Math.PI * 2;
const W = 1200;
const H = 440;
const RING = 84;
const SPEED = 205;
const n = (v) => +v.toFixed(2);

// `turn` is 1 for clockwise. Neighbours that turn opposite ways are joined by a
// line that crosses between them, as in the game.
const planets = [
  { x: 634, y: 284, r: 35, turn: 1, stone: "Malachite", secs: 26 },
  { x: 852, y: 142, r: 37, turn: -1, stone: "Carnelian", secs: 32, band: -16 },
  { x: 1070, y: 284, r: 34, turn: 1, stone: "Lapis lazuli", secs: 23 },
];

// The angles at which a line leaves ring `a` and meets ring `b`.
function tangent(a, b) {
  const gap = Math.hypot(b.x - a.x, b.y - a.y);
  const along = Math.atan2(b.y - a.y, b.x - a.x);
  const swing = a.turn === b.turn ? Math.PI / 2 : Math.acos((2 * RING) / gap);
  const leave = along - a.turn * swing;
  return [leave, a.turn === b.turn ? leave : leave + Math.PI];
}

const point = (p, a) => [n(p.x + Math.cos(a) * RING), n(p.y + Math.sin(a) * RING)];

// One closed trip: once round each planet and on to the next.
function trip() {
  const lines = planets.map((p, i) => tangent(p, planets[(i + 1) % planets.length]));
  let d = `M${point(planets[0], lines.at(-1)[1])}`;
  let length = 0;
  planets.forEach((p, i) => {
    const enter = lines.at(i - 1)[1];
    const [leave, land] = lines[i];
    const next = planets[(i + 1) % planets.length];
    const short = (((leave - enter) * p.turn) % TAU + TAU) % TAU;
    const sweep = p.turn > 0 ? 1 : 0;
    const total = short + TAU;
    // Under two turns in four parts, so no part passes half a circle.
    for (let k = 1; k <= 4; k++) {
      d += `A${RING} ${RING} 0 0 ${sweep} ${point(p, enter + (p.turn * total * k) / 4)}`;
    }
    const from = point(p, leave);
    const to = point(next, land);
    d += `L${to}`;
    length += total * RING + Math.hypot(to[0] - from[0], to[1] - from[1]);
  });
  return { d: `${d}Z`, length: n(length) };
}

async function webp(pixels) {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
  const page = await browser.newPage();
  const images = await page.evaluate(async (list) => {
    return list.map(({ data, width, height, size }) => {
      const raw = Uint8ClampedArray.from(atob(data), (c) => c.charCodeAt(0));
      const canvas = new OffscreenCanvas(width, height);
      const image = canvas.getContext("2d").createImageData(width, height);
      for (let i = 0, j = 0; i < raw.length; i += 3) {
        image.data.set([raw[i], raw[i + 1], raw[i + 2], 255], j);
        j += 4;
      }
      canvas.getContext("2d").putImageData(image, 0, 0);
      const small = document.createElement("canvas");
      [small.width, small.height] = size;
      const ctx = small.getContext("2d");
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(canvas, 0, 0, ...size);
      return small.toDataURL("image/webp", 0.82);
    });
  }, pixels);
  await browser.close();
  return images;
}

const maps = await webp(
  planets.map((p) => ({
    data: Buffer.from(makeStone(STONES.findIndex((s) => s.name === p.stone))).toString("base64"),
    width: 640,
    height: 320,
    size: [400, 200],
  })),
);

const { d, length } = trip();
const secs = n(length / SPEED);

// The comet is a dash moving along the trip. Longer, thinner dashes under it
// make the tail.
const dash = (long, width, more = "") =>
  `<use href="#trip" class="t" style="--l:${long}px;stroke-dasharray:${long} ${n(length - long)};stroke-width:${width}"${more}/>`;
const trail = Array.from({ length: 14 }, (_, k) => {
  const share = k / 14;
  return dash(n(150 * (1 - share)), n(0.8 + 7 * share * share));
}).join("");

const ticks = (count, from, long, short, every) => {
  let out = "";
  for (let k = 0; k < count; k++) {
    const a = (k / count) * TAU;
    const to = from + (k % every ? short : long);
    out += `M${n(Math.cos(a) * from)} ${n(Math.sin(a) * from)}L${n(Math.cos(a) * to)} ${n(Math.sin(a) * to)}`;
  }
  return out;
};

const planet = (p, i) => {
  const wide = n(p.r * TAU * 0.82);
  const high = n(wide / 2);
  const band = (half) =>
    p.band === undefined
      ? ""
      : [[1.42, 0.55, 1.2], [1.56, 0.95, 2.4], [1.7, 0.5, 1.2]]
          .map(([size, alpha, thick]) => {
            const rx = n(p.r * size);
            return `<path d="M${half ? rx : -rx} 0A${rx} ${n(rx * 0.26)} 0 0 1 ${half ? -rx : rx} 0" transform="rotate(${p.band})" fill="none" stroke="#e9bc68" stroke-width="${thick}" opacity="${half ? alpha : alpha * 0.55}"/>`;
          })
          .join("");
  return `<g transform="translate(${p.x} ${p.y})">
<circle r="${RING}" fill="#b0d0e0" fill-opacity=".045" stroke="#e9bc68" stroke-opacity=".5" stroke-width="1.2"/>
<path class="turn" d="${ticks(60, RING + 8, 15, 9, 5)}" stroke="#e9bc68" stroke-width="1.5" style="animation-duration:${90 + i * 20}s;animation-direction:${p.turn > 0 ? "normal" : "reverse"}"/>
${band(false)}
<g clip-path="url(#c${i})"><g transform="rotate(${[-14, 10, 18][i]})"><g class="roll" style="--w:-${wide}px;animation-duration:${p.secs}s"><image href="${maps[i]}" x="${-p.r - 4}" y="${n(-high / 2)}" width="${n(wide + 0.5)}" height="${high}" preserveAspectRatio="none"/><image href="${maps[i]}" x="${n(-p.r - 4 + wide)}" y="${n(-high / 2)}" width="${n(wide + 0.5)}" height="${high}" preserveAspectRatio="none"/></g></g></g>
<circle r="${p.r}" fill="url(#shade)"/><circle r="${p.r}" fill="url(#gloss)"/>
${band(true)}
</g>`;
};

const stars = Array.from({ length: 46 }, (_, i) => {
  const a = Math.sin(i * 127.1 + 3) * 43758.5453;
  const b = Math.sin(i * 269.5 + 7) * 24634.6345;
  const x = n((a - Math.floor(a)) * W);
  const y = n((b - Math.floor(b)) * H);
  if (i % 7) return `<circle cx="${x}" cy="${y}" r="${n(0.7 + (i % 5) * 0.16)}"/>`;
  const r = 5 + (i % 4);
  const q = r * 0.16;
  return `<path class="blink" style="animation-delay:-${i * 0.7}s" d="M${x} ${n(y - r)}L${n(x + q)} ${n(y - q)}L${n(x + r)} ${y}L${n(x + q)} ${n(y + q)}L${x} ${n(y + r)}L${n(x - q)} ${n(y + q)}L${n(x - r)} ${y}L${n(x - q)} ${n(y - q)}Z"/>`;
}).join("");

const gap = Math.hypot(planets[1].x - planets[0].x, planets[1].y - planets[0].y);
const compass = planets
  .map((p, i) => `<g transform="translate(${p.x} ${p.y})"><circle r="${n(gap)}"/><path class="turn" d="${ticks(120, gap + 3, 9, 9, 1)}" style="animation-duration:${420 + i * 60}s"/></g>`)
  .join("");

const pill = { x: 64, y: 292, h: 72, w: lettering.Play.width + 76 };

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" role="img" aria-labelledby="t">
<title id="t">Orrery. A comet flies from planet to planet without stopping. Click to play.</title>
<style>
.turn{animation:turn 90s linear infinite}
.roll{animation:roll 26s linear infinite}
.t{animation:fly ${secs}s linear infinite}
.blink{animation:blink 5s ease-in-out infinite}
@keyframes turn{to{transform:rotate(360deg)}}
@keyframes roll{to{transform:translateX(var(--w))}}
@keyframes fly{from{stroke-dashoffset:var(--l)}to{stroke-dashoffset:calc(var(--l) - ${length}px)}}
@keyframes blink{50%{opacity:.35}}
@media (prefers-reduced-motion:reduce){.turn,.roll,.t,.blink{animation-play-state:paused;animation-delay:-3s}}
</style>
<defs>
<radialGradient id="sky" cx=".6" cy=".3" r=".85"><stop stop-color="#0d4163"/><stop offset=".5" stop-color="#083049"/><stop offset="1" stop-color="#031624"/></radialGradient>
<radialGradient id="shade" cx=".3" cy=".25" r=".82"><stop stop-color="#04121c" stop-opacity="0"/><stop offset=".45" stop-color="#04121c" stop-opacity=".12"/><stop offset=".78" stop-color="#04121c" stop-opacity=".72"/><stop offset="1" stop-color="#04121c" stop-opacity=".9"/></radialGradient>
<radialGradient id="gloss" cx=".36" cy=".3" r=".3"><stop stop-color="#fff" stop-opacity=".8"/><stop offset=".25" stop-color="#fff" stop-opacity=".26"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>
<clipPath id="frame"><rect width="${W}" height="${H}" rx="18"/></clipPath>
${planets.map((p, i) => `<clipPath id="c${i}"><circle r="${p.r}"/></clipPath>`).join("")}
<path id="trip" d="${d}" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
</defs>
<g clip-path="url(#frame)">
<rect width="${W}" height="${H}" fill="url(#sky)"/>
<g fill="#b0d0e0" opacity=".6">${stars}</g>
<g fill="none" stroke="#b0d0e0" stroke-opacity=".15">${compass}</g>
<use href="#trip" stroke="#e9bc68" stroke-opacity=".42" stroke-width="1.3"/>
${planets.map(planet).join("\n")}
<g stroke="#ffcd78" stroke-opacity=".17" style="mix-blend-mode:screen">${trail}</g>
${[50, 43, 36, 30, 24, 19, 15].map((width) => dash(0.1, width, ' stroke="#ffcf80" stroke-opacity=".065"')).join("")}
${dash(0.1, 11, ' stroke="#fff4d6"')}
<path transform="translate(56 214)" fill="#f4eedd" d="${lettering.Orrery.d}"/>
<rect x="${pill.x}" y="${pill.y}" width="${n(pill.w)}" height="${pill.h}" rx="${pill.h / 2}" fill="#e9bc68"/>
<path transform="translate(${pill.x + 38} ${pill.y + 47})" fill="#031624" d="${lettering.Play.d}"/>
</g>
</svg>
`;

writeFileSync(new URL("../assets/preview.svg", import.meta.url), svg);
console.log(`assets/preview.svg, ${Math.round(svg.length / 1024)} KB, loops every ${secs} seconds`);
