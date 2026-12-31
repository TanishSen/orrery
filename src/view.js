// Draws the chart: an engraved sky, stone planets on graduated rings, one comet.

import { TURNS, foresee } from "./engine.js";
import { MOST, along, figure, measure } from "./figures.js";
import { SKIES, skyAt } from "./skies.js";
import { Sphere } from "./sphere.js";
import { starPlanet } from "./stars.js";
import { STONES } from "./stones.js";

const TAU = Math.PI * 2;
const TICKS = 72;
const TRAIL = 0.62; // seconds of light behind the comet
const brass = (alpha) => `rgba(233, 188, 104, ${alpha})`;

const clamp = (n, low, high) => Math.min(high, Math.max(low, n));
const ease = (t) => 1 - (1 - t) ** 3;
const glide = (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2);
const mix = (a, b, t) => a + (b - a) * t;

// After the comet is lost the chart is held for a moment, then the planets leave
// it one after another to make their figure.
const HOLD = 0.9;
const GLIDE = 1.15;
const STAGGER = 0.045;
const DRAW = 1.3;

const DAWN = 2.6; // seconds a new sky takes to come up

export class View {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d", { alpha: false });
    this.still = false; // set when the visitor has asked for less motion
    this.wordsTop = 0; // where the words start, on a tall screen
    this.boardWidth = 0; // room kept for the top players, on a wide one
    this.time = 0;
    this.starry = false; // whether this trip can earn life stars
    this.camera = null;
    this.stars = makeStars();
    this.stale = false; // set when what was painted before may be gone
    this.keep(canvas);
    this.glow = this.keep(makeGlow());
    this.reset();
    this.resize();
  }

  // A phone that runs short of graphics memory, in a video call for example, throws away
  // what is on a canvas. The browser gives the empty canvas back and says so.
  keep(canvas) {
    canvas.addEventListener("contextrestored", () => (this.stale = true));
    return canvas;
  }

  // Paint the pictures that are used again and again once more.
  refresh() {
    this.stale = false;
    this.painted = [];
    this.glow = this.keep(makeGlow());
    for (const d of this.dress) d.sphere = null;
  }

  // Forget the last game's planets, route and light.
  reset() {
    this.dress = [];
    this.trail = [];
    this.clearRoute();
    this.notes = [];
    this.lostFor = 0;
    this.figure = null;
    this.sky = this.lastSky = 0;
    this.dawn = 1; // how far the sky has come up over the last one
    this.painted = this.painted?.slice(0, 1) ?? []; // the skies in use, only the first one now
    this.mixInk();
  }

  // The ink of the chart takes a little of its color from the sky.
  mixInk() {
    const [from, to] = [SKIES[this.lastSky], SKIES[this.sky]];
    const blend = (key) => to[key].map((v, i) => mix(from[key][i], v, this.dawn));
    this.ink = blend("line").map(Math.round).join(", ");
    this.rim = blend("rim");
  }

  line(alpha) {
    return `rgba(${this.ink}, ${alpha})`;
  }

  // The trip is over: turn its planets into a figure, the ones it leapt past too.
  makeFigure(game, planets) {
    const shape = figure(planets);
    const n = shape.points.length;
    let gap = 1.1;
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < i; j++) {
        gap = Math.min(gap, Math.hypot(shape.points[i][0] - shape.points[j][0], shape.points[i][1] - shape.points[j][1]));
      }
    }
    const xs = shape.points.map((p) => p[0]);
    const ys = shape.points.map((p) => p[1]);
    const [top, bottom] = [Math.min(...ys), Math.max(...ys)];
    this.figure = {
      ...shape,
      span: {
        width: Math.max(1, 2 * Math.max(...xs.map(Math.abs))),
        height: Math.max(1, bottom - top),
        middle: (top + bottom) / 2,
      },
      first: game.at - n + 1,
      gap,
      strokes: shape.strokes.map((line) => {
        const length = measure(line);
        const steps = Math.ceil(length / 0.012);
        return Array.from({ length: steps + 1 }, (_, i) => along(line, (i / steps) * length));
      }),
      reach: measure(shape.trace),
      settled: HOLD + GLIDE + STAGGER * (n - 1), // when the last planet arrives
      t: this.still ? 60 : 0,
      run: 0, // how far the comet has gone round it
    };
    this.trail = [];
  }

  // A lost comet is back on its ring, and the way it was lost is forgotten.
  carryOn() {
    this.lostFor = 0;
    this.trail = [];
    if (this.leg) this.route = this.route.filter((leg) => leg !== this.leg);
    this.leg = null;
  }

  clearRoute() {
    this.route = [];
    this.leg = null;
  }

  resize() {
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    // Its own size, not the window's: on a phone the two can differ for a while.
    this.width = this.canvas.clientWidth;
    this.height = this.canvas.clientHeight;
    this.canvas.width = Math.round(this.width * this.dpr);
    this.canvas.height = Math.round(this.height * this.dpr);
    this.wide = this.width > this.height * 1.05;
    this.scale = this.wide
      ? clamp(Math.min(this.width / 700, this.height / 520), 0.5, 1.6)
      : clamp(Math.min(this.width / 450, this.height / 640), 0.5, 1.6);
    this.painted = []; // the size has changed, so paint again
    for (const d of this.dress) d.sphere = null;
    this.camera = null;
  }

  // Each planet gets a stone, never the same as the two before it. Soon after
  // the sky changes, the stones that came with it appear.
  pickStone(game, n) {
    const score = game.demo ? 0 : game.score + Math.max(0, n - game.at);
    const { fresh, stones } = SKIES[skyAt(score)];
    const unseen = fresh.find((i) => !this.dress.some((d) => d.stone === i));
    if (unseen !== undefined) return unseen;
    const recent = this.dress.slice(-2).map((d) => d.stone);
    const choice = [...fresh, ...stones].filter((i) => !recent.includes(i));
    return choice[Math.floor(game.planets[n].look * choice.length)];
  }

  dressPlanets(game) {
    while (this.dress.length < game.planets.length) {
      const p = game.planets[this.dress.length];
      const extra = (p.look * 97) % 1;
      this.dress.push({
        stone: this.pickStone(game, this.dress.length),
        sphere: null,
        alpha: this.dress.length < 2 ? 1 : 0,
        pulse: 1,
        spin: p.look * 7,
        rate: (0.03 + 0.02 * ((p.look * 31) % 1)) * (p.look < 0.8 ? 1 : -1),
        tilt: ((p.look * 53) % 1) * 0.9 - 0.45,
        band: extra < 0.24,
        moon: extra > 0.24 && extra < 0.52,
      });
    }
  }

  // Follow the comet and remember where it has been.
  track(game, dt) {
    if (this.figure) return; // the trip is over, and the comet belongs to the figure
    const { comet } = game;
    this.trail.push({ x: comet.x, y: comet.y, t: this.time });
    while (this.trail.length && this.time - this.trail[0].t > TRAIL) this.trail.shift();
    if (game.phase === "flight" && this.leg?.from !== game.at) {
      this.route.push((this.leg = { from: game.at, points: [] }));
      if (game.demo && this.route.length > 3) this.route.shift();
    }
    // Keep drawing for a moment after a catch, until the line meets the ring.
    const p = game.planets[game.at];
    const off = Math.abs(Math.hypot(comet.x - p.x, comet.y - p.y) - p.ring);
    const landing = game.phase === "orbit" && this.leg?.from < game.at && !this.leg.done;
    if (landing && off < 1.5) this.leg.done = true;
    if (this.leg && (landing || game.phase === "flight")) this.leg.points.push(comet.x, comet.y);
    if (game.phase === "lost") this.lostFor += dt;
  }

  caught(event, index) {
    const d = this.dress[index];
    d.pulse = 0;
    const text = event.skipped ? "Leap" : event.graze ? "Graze" : "";
    if (text && event.points > 1) {
      const p = event.planet;
      this.notes.push({ text: `${text} +${event.points - 1}`, planet: p, t: 0 });
    }
  }

  // A planet has just brought a life star.
  starred(planet) {
    this.notes.push({ text: "★ Life star", planet, t: 0 });
  }

  // Where the action sits: beside the words, or the whole screen while playing.
  aimCamera(game, mode, dt) {
    const { width: w, height: h, wide } = this;
    const words = mode !== "play";
    let box = { x: 0, y: 0, w, h };
    if (words && wide) box = { x: w * 0.4, y: 0, w: w * 0.6 - (mode === "title" ? this.boardWidth : 0), h };
    else if (mode === "title") box = { x: 0, y: 0, w, h: Math.max(this.wordsTop, h * 0.2) };
    else if (mode === "over") box = { x: 0, y: 72, w, h: Math.max(this.wordsTop - 84, h * 0.2) };

    let x;
    let y;
    let s;
    if (mode === "over") {
      let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
      // Only the end of a long trip, so that the place where it was lost can be seen.
      const first = Math.min(game.at, Math.max(game.from, game.at - 24));
      for (const p of game.planets.slice(first, game.at + 1)) {
        const r = p.ring + 40;
        x0 = Math.min(x0, p.x - r);
        x1 = Math.max(x1, p.x + r);
        y0 = Math.min(y0, p.y - r);
        y1 = Math.max(y1, p.y + r);
      }
      x = (x0 + x1) / 2;
      y = (y0 + y1) / 2;
      s = clamp(Math.min((box.w * 0.9) / (x1 - x0), (box.h * 0.84) / (y1 - y0)), 0.09, this.scale);
    } else {
      const a = game.planets[game.at];
      const b = game.planets[game.at + 1];
      x = (a.homeX + b.homeX) / 2;
      y = (a.homeY + b.homeY) / 2;
      s = words ? Math.min(this.scale, box.w / 560, box.h / (wide ? 520 : 610)) : this.scale;
    }

    if (mode === "over" && this.figure) this.placeFigure(x, y, s, box);
    const goal = [x, y, Math.log(s), box.x + box.w / 2, box.y + box.h / 2];
    if (!this.camera) this.camera = { at: goal.slice(), speed: goal.map(() => 0) };
    const { at, speed } = this.camera;
    const k = mode === "over" ? 3.4 : 4.2;
    for (let i = 0; i < goal.length; i++) {
      speed[i] += ((goal[i] - at[i]) * k * k - 2 * k * speed[i]) * dt;
      at[i] += speed[i] * dt;
    }
    if (this.still && mode === "over") this.camera = { at: goal, speed: goal.map(() => 0) };
  }

  // Where a place in the sky is on the screen.
  onScreen({ x, y }) {
    const [cx, cy, zoom, left, top] = this.camera.at;
    return { x: left + (x - cx) * Math.exp(zoom), y: top + (y - cy) * Math.exp(zoom) };
  }

  // How many planets have reached the figure.
  landed() {
    const f = this.figure;
    if (!f || this.still) return 0;
    return clamp(Math.floor((f.t - HOLD - GLIDE * 0.85) / STAGGER) + 1, 0, f.points.length);
  }

  // The figure sits where the camera will come to rest, so nothing else moves.
  placeFigure(x, y, s, box) {
    const f = this.figure;
    const caption = 58;
    const { width, height } = f.span;
    let half = Infinity;
    let radius = 0;
    // Bigger planets leave less room for the figure, so settle on both together.
    for (let i = 0; i < 4; i++) {
      const edge = 3 * radius;
      half = Math.min((box.w * 0.86 - edge) / width, (box.h * 0.94 - caption - edge) / height, 300);
      radius = clamp(f.gap * half * 0.27, 3.5, 38);
    }
    f.x = x;
    f.half = half / s;
    f.radius = radius / s;
    f.ring = (radius * 1.5) / s;
    // Centre the figure and its caption as one.
    f.y = y - caption / 2 / s - f.span.middle * f.half;
    f.caption = f.y + (f.span.middle + height / 2) * f.half + f.ring + 32 / s;
    f.pixels = Math.max(6, Math.round(radius * this.dpr));
  }

  // Where planet `i` is on its way from the chart to the figure.
  spot(game, i) {
    const p = game.planets[i];
    const f = this.figure;
    const k = i - (f?.first ?? 0);
    if (!f?.half || k < 0 || k >= f.points.length) return p;
    const t = glide(clamp((f.t - HOLD - k * STAGGER) / GLIDE, 0, 1));
    if (!t) return p;
    let [u, v] = f.points[k];
    if (f.orbits) {
      const [radius, rate] = f.orbits[k];
      const a = Math.atan2(v, u) + (this.still ? 0 : rate * Math.max(0, f.t - f.settled));
      if (radius) [u, v] = [Math.cos(a) * radius, Math.sin(a) * radius];
    }
    [u, v] = this.turned([u, v]);
    // Once there, each planet floats a little, so the figure is never quite still.
    const float = this.still ? 0 : f.half * 0.008 * t;
    return {
      ...p,
      x: mix(p.x, f.x + u * f.half + float * Math.sin(this.time * 0.9 + k * 1.7), t),
      y: mix(p.y, f.y + v * f.half + float * Math.cos(this.time * 0.8 + k * 2.3), t),
      ring: mix(p.ring, f.ring, t),
      radius: mix(p.radius, f.radius, t),
      sway: 0,
      there: t,
    };
  }

  // Where a place in the figure is, once the figure has turned.
  turned([u, v]) {
    const f = this.figure;
    if (!f.spin || this.still) return [u, v];
    const a = f.spin * Math.max(0, f.t - f.settled);
    const [cos, sin] = [Math.cos(a), Math.sin(a)];
    return [u * cos - v * sin, u * sin + v * cos];
  }

  drawFigure(game, dt) {
    const f = this.figure;
    if (!f?.half) return;
    const { ctx, s } = this;
    f.t += dt;
    const drawn = clamp((f.t - f.settled + 0.35) / DRAW, 0, 1);
    if (!drawn) return;
    const spots = f.points.map((_, k) => this.spot(game, f.first + k));

    // The lines, drawn from planet to planet and broken where a ring is.
    ctx.lineWidth = 1.4 / s;
    ctx.strokeStyle = brass(0.8);
    ctx.lineJoin = "round";
    ctx.beginPath();
    for (const line of f.strokes) {
      let down = false;
      const end = line.length * glide(drawn);
      for (let i = 0; i < end; i++) {
        const [u, v] = this.turned(line[i]);
        const x = f.x + u * f.half;
        const y = f.y + v * f.half;
        const hidden = spots.some((p) => (p.x - x) ** 2 + (p.y - y) ** 2 < p.ring ** 2);
        if (down && !hidden) ctx.lineTo(x, y);
        else if (!hidden) ctx.moveTo(x, y);
        down = !hidden;
      }
    }
    ctx.stroke();

    ctx.fillStyle = `rgba(244, 238, 221, ${0.95 * drawn})`;
    ctx.font = `italic 500 ${28 / s}px Cormorant, serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(`The ${f.name}`, f.x, f.caption);

    // The comet comes back and runs round the figure for as long as you look.
    if (this.still || drawn < 1) return;
    f.run = (f.run + (dt * 150) / s / f.half) % f.reach;
    const [u, v] = this.turned(along(f.trace, f.run));
    const x = f.x + u * f.half;
    const y = f.y + v * f.half;
    this.trail.push({ x, y, t: this.time });
    while (this.time - this.trail[0].t > TRAIL) this.trail.shift();
    f.comet = { x, y };
    this.drawComet(x, y, clamp((f.t - f.settled + 0.35 - DRAW) / 0.8, 0, 1), 0.8 / s);
  }

  draw(game, mode, dt) {
    if (this.stale) this.refresh();
    this.time += dt;
    this.frames = (this.frames ?? 0) + 1;
    this.busy = false;
    this.dressPlanets(game);
    this.aimCamera(game, mode, dt);
    const { ctx, dpr } = this;
    const [cx, cy, logScale, ax, ay] = this.camera.at;
    const s = Math.exp(logScale);
    this.s = s;
    this.left = cx - ax / s;
    this.top = cy - ay / s;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    this.drawSky(game.demo ? 0 : skyAt(game.score), dt);
    this.drawStars();

    ctx.setTransform(dpr * s, 0, 0, dpr * s, -this.left * dpr * s, -this.top * dpr * s);
    this.drawCompass(game, mode);
    if (mode !== "title" || this.wide) this.drawRoute(game, mode); // it would run under the words
    if (mode === "over") this.drawFigure(game, dt);
    for (let i = 0; i < game.planets.length; i++) this.drawPlanet(game, i, mode, dt);
    if (mode === "play" && game.at - game.from < 3) this.drawAim(game);
    const { x, y } = game.comet;
    if (!this.figure) this.drawComet(x, y, clamp(1 - this.lostFor / 1.1, 0, 1), 1 / Math.max(0.8, Math.min(1, s)));
    this.drawNotes(dt);
  }

  seen(p, reach) {
    const pad = reach * this.s;
    const x = (p.x - this.left) * this.s;
    const y = (p.y - this.top) * this.s;
    return x > -pad && y > -pad && x < this.width + pad && y < this.height + pad;
  }

  // A new sky comes up slowly over the last one.
  drawSky(goal, dt) {
    const { ctx, canvas, painted } = this;
    if (this.dawn === 1 && goal !== this.sky) {
      [this.lastSky, this.sky, this.dawn] = [this.sky, goal, 0];
    }
    const paint = (i) => ctx.drawImage((painted[i] ??= this.keep(makeSky(canvas.width, canvas.height, SKIES[i].light))), 0, 0);
    // A plain color first. It wipes the last frame even when a painted sky is gone.
    ctx.fillStyle = SKIES[this.sky].light[1];
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (this.dawn < 1) {
      this.dawn = Math.min(1, this.dawn + dt / DAWN);
      this.mixInk();
      paint(this.lastSky);
      ctx.globalAlpha = this.dawn;
      if (this.dawn === 1) delete painted[this.lastSky]; // each one is as big as the screen
    }
    paint(this.sky);
    ctx.globalAlpha = 1;
  }

  drawStars() {
    const { ctx, dpr, width, height } = this;
    const across = 900;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    for (const star of this.stars) {
      const x = mod(star.x - this.left * star.depth, across);
      const y = mod(star.y - this.top * star.depth, across);
      const blink = this.still ? 1 : 0.72 + 0.28 * Math.sin(this.time * star.rate + star.x);
      ctx.fillStyle = this.line(star.alpha * blink);
      for (let px = x; px < width + 6; px += across) {
        for (let py = y; py < height + 6; py += across) {
          if (star.points) drawSpark(ctx, px, py, star.size * (0.85 + 0.15 * blink));
          else ctx.fillRect(px, py, star.size, star.size);
        }
      }
    }
  }

  // The faint construction lines: a circle through each neighbour, and an arm
  // from planet to planet.
  drawCompass(game, mode) {
    const { ctx, s } = this;
    const fade = mode === "over" ? 0.5 * this.chartLeft() : 1;
    const turn = this.still ? 0 : this.time * 0.012;
    for (let i = Math.max(0, game.at - 2); i < game.planets.length - 1; i++) {
      const p = game.planets[i];
      const q = game.planets[i + 1];
      const near = this.dress[i].alpha * this.dress[Math.min(i + 1, this.dress.length - 1)].alpha;
      const alpha = near * fade * (i < game.at ? 0.5 : 1);
      if (alpha < 0.02) continue;
      const gap = Math.hypot(q.homeX - p.homeX, q.homeY - p.homeY);
      ctx.strokeStyle = this.line(0.13 * alpha);
      ctx.lineWidth = 1 / s;
      circle(ctx, p.homeX, p.homeY, gap);
      ctx.lineWidth = 9;
      ctx.setLineDash([1 / s, (gap * TAU) / 180 - 1 / s]);
      ctx.lineDashOffset = turn * gap * (i % 2 ? 1 : -1);
      circle(ctx, p.homeX, p.homeY, gap + 6);
      ctx.setLineDash([]);
      ctx.lineWidth = 1 / s;
      ctx.strokeStyle = this.line(0.2 * alpha);
      ctx.beginPath();
      ctx.moveTo(p.homeX, p.homeY);
      ctx.lineTo(q.homeX, q.homeY);
      ctx.stroke();
    }
  }

  // How much of the chart is still showing, from 1 down to 0.
  chartLeft() {
    return this.figure ? clamp(1 - (this.figure.t - HOLD) / 0.7, 0, 1) : 1;
  }

  // The way the comet has come, left on the chart as an engraved line.
  drawRoute(game, mode) {
    const { ctx, s } = this;
    const shown = this.chartLeft();
    if (!shown) return;
    ctx.lineWidth = 1.4 / s;
    ctx.lineJoin = "round";
    for (const leg of this.route) {
      if (leg.from < game.at - (mode === "title" ? 1 : MOST)) continue;
      const { points } = leg;
      const last = leg === this.route.at(-1) && game.phase === "lost";
      ctx.strokeStyle = brass((last ? 0.35 : mode === "over" ? 0.95 : 0.55) * shown);
      ctx.beginPath();
      for (let i = 0; i < points.length; i += 2) ctx.lineTo(points[i], points[i + 1]);
      ctx.stroke();
    }
  }

  // The planet that brings the next life star: gold light, and a star over its ring.
  drawHalo(p) {
    const { ctx, s } = this;
    const beat = this.still ? 0.5 : 0.5 + 0.5 * Math.sin(this.time * 3);
    const light = ctx.createRadialGradient(p.x, p.y, p.radius * 0.8, p.x, p.y, p.ring);
    light.addColorStop(0, `rgba(255, 205, 110, ${0.5 + 0.2 * beat})`);
    light.addColorStop(1, "rgba(255, 190, 90, 0)");
    ctx.fillStyle = light;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.ring, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = brass(0.9);
    ctx.lineWidth = 2.5 / s;
    circle(ctx, p.x, p.y, p.ring);
    ctx.fillStyle = brass(1);
    ctx.beginPath();
    for (let k = 0; k < 10; k++) {
      const a = -Math.PI / 2 + (k * TAU) / 10;
      const r = (k % 2 ? 6 : 14) * (1 + 0.12 * beat);
      ctx.lineTo(p.x + Math.cos(a) * r, p.y - p.ring - 26 + Math.sin(a) * r);
    }
    ctx.fill();
  }

  drawPlanet(game, i, mode, dt) {
    const { ctx, s } = this;
    const p = this.spot(game, i);
    const d = this.dress[i];
    const ahead = i - game.at;
    let goal = ahead <= 1 ? 1 : ahead === 2 ? 0.45 : 0;
    if (mode === "over") goal = ahead > 0 || i < (this.figure?.first ?? game.from) ? 0 : 1;
    if (mode === "title" && ahead < 0) goal = 0; // keep the space behind the words clear
    if (mode === "title" && ahead > 1 && this.boardWidth) goal = 0; // and behind the board
    d.alpha += (goal - d.alpha) * (1 - Math.exp(-4 * dt));
    d.pulse = Math.min(1, d.pulse + dt / 0.9);
    // Planets left behind only need their last picture, for the chart at the end.
    // The demo has no chart, so it lets them go.
    if (ahead < -2 && mode === "title") d.sphere = null;
    else if (ahead < -2 && !d.small) d.sphere?.settle();
    if (d.alpha < 0.01 || !this.seen(p, p.ring + 60)) return;

    ctx.globalAlpha = d.alpha;
    if (p.sway) this.drawRail(p);
    if (ahead === 0 && mode !== "over") this.drawDial(game, p);
    else this.drawRing(p, ahead, i, mode);
    const star = mode === "play" && this.starry && ahead > 0 && i === starPlanet(game);
    if (star) this.drawHalo(p);
    if (d.pulse < 1) {
      ctx.strokeStyle = brass(0.8 * (1 - d.pulse) ** 2);
      ctx.lineWidth = 1.5 / s;
      circle(ctx, p.x, p.y, p.ring + 60 * ease(d.pulse));
    }

    // Once in the figure a planet is smaller, so it can turn again cheaply. One
    // new sphere a frame is plenty.
    const arrived = p.there === 1;
    if (arrived && !d.small && !this.busy) {
      d.sphere = null;
      d.small = this.busy = true;
    }
    if (!d.sphere) {
      const radius = d.small ? this.figure.pixels : Math.round(clamp(p.radius * this.scale * this.dpr, 8, 130));
      d.sphere = new Sphere(d.stone, radius, d.tilt);
      this.keep(d.sphere.canvas);
    }
    if (!this.still) d.spin += d.rate * dt;
    const turning = arrived ? d.small && (this.frames + i) % 2 : Math.abs(ahead) <= 2;
    if (!d.sphere.ready || (turning && !this.still)) d.sphere.draw(d.spin, this.rim);

    if (d.band) this.drawBand(p, d, true);
    if (d.moon) this.drawMoon(p, d, true);
    const size = (d.sphere.size / d.sphere.radius) * p.radius;
    if (d.sphere.ready) ctx.drawImage(d.sphere.canvas, p.x - size / 2, p.y - size / 2, size, size);
    if (d.band) this.drawBand(p, d, false);
    if (d.moon) this.drawMoon(p, d, false);

    if (mode !== "over" && ahead >= 0 && s > 0.45) {
      ctx.fillStyle = star ? brass(1) : this.line(ahead === 0 ? 0.6 : 0.85);
      ctx.font = `italic 500 ${21 / Math.max(1, s * 0.85)}px Cormorant, serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(star ? "Life star" : STONES[d.stone].name, p.x, p.y + p.ring + 40);
    }
    ctx.globalAlpha = 1;
  }

  drawRing(p, ahead, i, mode) {
    const { ctx, s } = this;
    const past = ahead < 0 || mode === "over";
    if (!past) {
      ctx.fillStyle = this.line(0.045);
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.ring, 0, TAU);
      ctx.fill();
    }
    ctx.lineWidth = 1.2 / s;
    let shine = mode === "over" ? 0.7 : 0.42;
    if (p.there && this.figure.comet) {
      // The ring lights up as the comet passes behind it.
      const { x, y } = this.figure.comet;
      shine = 0.55 + 0.45 * Math.exp(-((Math.hypot(p.x - x, p.y - y) / (p.ring * 1.3)) ** 2));
    }
    ctx.strokeStyle = past ? brass(shine) : this.line(0.62);
    circle(ctx, p.x, p.y, p.ring);
    if (past) return;
    const spin = this.still ? 0 : this.time * 0.09 * (i % 2 ? 1 : -1);
    ctx.lineWidth = 1 / s;
    ctx.strokeStyle = this.line(0.42);
    ctx.beginPath();
    for (let k = 0; k < TICKS; k++) {
      const a = (k / TICKS) * TAU + spin;
      tick(ctx, p, a, p.ring + 7, k % 6 ? 5 : 9);
    }
    ctx.stroke();
  }

  // The current ring is a dial with three turns on it. The comet wears each
  // mark down as it passes.
  drawDial(game, p) {
    const { ctx, s } = this;
    const endless = game.at <= game.from || game.demo;
    ctx.lineWidth = 1.2 / s;
    ctx.strokeStyle = brass(0.5);
    circle(ctx, p.x, p.y, p.ring);
    ctx.lineWidth = 1.5 / s;
    ctx.strokeStyle = brass(0.95);
    ctx.beginPath();
    for (let k = 0; k < TICKS; k++) {
      const a = (k / TICKS) * TAU;
      let left = TURNS;
      if (!endless) {
        const behind = game.swept - mod((a - game.sweptFrom) * game.turn, TAU);
        if (behind > 0) {
          const passes = behind / TAU;
          left = TURNS - Math.floor(passes) - Math.min(1, (passes % 1) * 7);
        }
      }
      if (left <= 0.02) continue;
      tick(ctx, p, a, p.ring + 7, (k % 6 ? 3.4 : 5.2) * left);
    }
    ctx.stroke();
  }

  drawRail(p) {
    const { ctx, s } = this;
    ctx.strokeStyle = this.line(0.35);
    ctx.lineWidth = 1 / s;
    const reach = p.sway + p.ring;
    ctx.beginPath();
    ctx.moveTo(p.homeX - p.swayX * reach, p.homeY - p.swayY * reach);
    ctx.lineTo(p.homeX + p.swayX * reach, p.homeY + p.swayY * reach);
    ctx.stroke();
  }

  drawBand(p, d, back) {
    const { ctx, s } = this;
    const [from, to] = back ? [Math.PI, TAU] : [0, Math.PI];
    for (const [size, alpha, wide] of [[1.42, 0.55, 1.2], [1.56, 0.95, 2.4], [1.7, 0.5, 1.2]]) {
      ctx.strokeStyle = brass(alpha * (back ? 0.55 : 1));
      ctx.lineWidth = p.there ? mix(wide / Math.max(s, 0.7), wide * p.radius * 0.028, p.there) : wide / Math.max(s, 0.7);
      ctx.beginPath();
      ctx.ellipse(p.x, p.y, p.radius * size, p.radius * size * 0.26, d.tilt, from, to);
      ctx.stroke();
    }
  }

  drawMoon(p, d, back) {
    const a = this.still ? 0.6 : this.time * 0.9 + d.spin * 9;
    if (Math.sin(a) < 0 !== back) return;
    const { ctx } = this;
    const far = p.radius * 1.5;
    const u = Math.cos(a) * far;
    const v = Math.sin(a) * far * 0.3;
    const x = p.x + u * Math.cos(d.tilt) - v * Math.sin(d.tilt);
    const y = p.y + u * Math.sin(d.tilt) + v * Math.cos(d.tilt);
    const r = p.radius * 0.13;
    const shade = ctx.createRadialGradient(x - r * 0.4, y - r * 0.5, r * 0.1, x, y, r);
    shade.addColorStop(0, "#fff6df");
    shade.addColorStop(0.5, "#cbbf9f");
    shade.addColorStop(1, "#3c4a55");
    ctx.fillStyle = shade;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    ctx.fill();
  }

  // For the first few planets, show where the comet would go.
  drawAim(game) {
    if (game.phase !== "orbit") return;
    const { ctx, s } = this;
    const { x, y } = game.comet;
    const { points, planet: good } = foresee(game);
    const reach = good ? Infinity : 96;
    ctx.strokeStyle = good ? brass(1) : this.line(0.5);
    ctx.lineWidth = (good ? 2.4 : 1.6) / s;
    ctx.lineCap = "round";
    ctx.setLineDash([0.1, 9]);
    ctx.beginPath();
    for (const [u, v] of points) {
      const far = Math.hypot(u - x, v - y);
      if (far > reach) break;
      if (far >= 16) ctx.lineTo(u, v);
    }
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.lineCap = "butt";
  }

  drawComet(x, y, fade, small) {
    const { ctx, trail } = this;
    if (!fade) return;
    ctx.globalCompositeOperation = "lighter";
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    // Many faint strokes, each a little shorter and wider than the last, so the
    // light tapers without a seam.
    const layers = 16;
    ctx.strokeStyle = `rgba(255, 205, 120, ${0.085 * fade})`;
    for (let k = 0; k < layers; k++) {
      const share = k / layers;
      const from = trail.findIndex((q) => (this.time - q.t) / TRAIL < 1 - share);
      if (from < 0 || trail.length - from < 2) break;
      ctx.lineWidth = (0.8 + 7.4 * share * share) * small;
      ctx.beginPath();
      for (let i = from; i < trail.length; i++) ctx.lineTo(trail[i].x, trail[i].y);
      ctx.stroke();
    }
    ctx.lineCap = "butt";
    ctx.globalAlpha = fade;
    const size = 62 * small;
    ctx.drawImage(this.glow, x - size / 2, y - size / 2, size, size);
    ctx.globalCompositeOperation = "source-over";
    ctx.fillStyle = "#fff4d6";
    ctx.beginPath();
    ctx.arc(x, y, 4.6 * small, 0, TAU);
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  drawNotes(dt) {
    const { ctx } = this;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = "italic 500 30px Cormorant, serif";
    for (const note of this.notes) {
      note.t += dt / 1.3;
      const { planet } = note;
      ctx.fillStyle = `rgba(255, 226, 160, ${clamp((1 - note.t) * 2.2, 0, 1)})`;
      ctx.fillText(note.text, planet.x, planet.y - planet.ring - 36 - 16 * ease(clamp(note.t, 0, 1)));
    }
    this.notes = this.notes.filter((note) => note.t < 1);
  }
}

const mod = (a, n) => ((a % n) + n) % n;

function circle(ctx, x, y, r) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.stroke();
}

function tick(ctx, p, angle, from, length) {
  const x = Math.cos(angle);
  const y = Math.sin(angle);
  ctx.moveTo(p.x + x * from, p.y + y * from);
  ctx.lineTo(p.x + x * (from + length), p.y + y * (from + length));
}

function drawSpark(ctx, x, y, r) {
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    const d = i % 2 ? r * 0.2 : r;
    ctx.lineTo(x + Math.cos(a) * d, y + Math.sin(a) * d);
  }
  ctx.fill();
}

function makeStars() {
  const stars = [];
  let a = 11;
  const next = () => (a = (a * 48271) % 2147483647) / 2147483647;
  for (let i = 0; i < 120; i++) {
    stars.push({
      x: next() * 900,
      y: next() * 900,
      depth: i % 3 ? 0.12 : 0.26,
      size: 0.8 + next() * 1.1,
      alpha: 0.22 + next() * 0.4,
      rate: 0.5 + next() * 1.6,
    });
  }
  for (let i = 0; i < 9; i++) {
    stars.push({
      x: next() * 900,
      y: next() * 900,
      depth: 0.26,
      size: 5 + next() * 4,
      alpha: 0.6,
      rate: 0.4 + next(),
      points: true,
    });
  }
  return stars;
}

function makeGlow() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext("2d");
  const light = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  light.addColorStop(0, "rgba(255, 220, 150, 0.85)");
  light.addColorStop(0.16, "rgba(255, 200, 110, 0.38)");
  light.addColorStop(0.5, "rgba(255, 180, 80, 0.08)");
  light.addColorStop(1, "rgba(255, 170, 60, 0)");
  ctx.fillStyle = light;
  ctx.fillRect(0, 0, 128, 128);
  return canvas;
}

// Lighter where the light comes from, with a fine grain so the gradient never shows
// steps.
function makeSky(width, height, colors) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  const reach = Math.hypot(width, height);
  const light = ctx.createRadialGradient(width * 0.42, height * 0.34, 0, width * 0.42, height * 0.34, reach * 0.72);
  light.addColorStop(0, colors[0]);
  light.addColorStop(0.45, colors[1]);
  light.addColorStop(1, colors[2]);
  ctx.fillStyle = light;
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = ctx.createPattern(makeGrain(), "repeat");
  ctx.fillRect(0, 0, width, height);
  return canvas;
}

function makeGrain() {
  const grain = document.createElement("canvas");
  grain.width = grain.height = 192;
  const g = grain.getContext("2d");
  const image = g.createImageData(192, 192);
  for (let i = 0; i < image.data.length; i += 4) {
    const v = Math.random() * 255;
    image.data[i] = image.data[i + 1] = image.data[i + 2] = v;
    image.data[i + 3] = 11;
  }
  g.putImageData(image, 0, 0);
  return grain;
}
