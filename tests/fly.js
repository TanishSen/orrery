// Plays a game the way the page does, and writes down the run as it goes.
import * as engine from "../src/engine.js";
import { headingOf } from "../src/replay.js";

// `rules` are older ones, for a trip as an app flies it that has no others yet.
export function fly({ seed, wide = true, start = -1, goal = 8, wait = 0.55, rules = engine }) {
  const { STEP, createGame, release, shouldRelease, step, takeOver } = rules;
  const game = createGame({ seed, heading: headingOf(wide), demo: start >= 0 });
  const run = { seed, wide, start, releases: [] };
  const news = []; // what the page would tell the server, as it happens
  const tell = (steps) => news.push({ releases: run.releases.length, step: steps, score: game.score });
  for (let now = 0; now < 200000; now++) {
    if (now === start) takeOver(game);
    if (now < start) {
      if (shouldRelease(game)) release(game);
    } else {
      const done = game.score >= goal;
      const away = game.planets.slice(game.at + 1).every((p) => {
        const c = game.comet;
        return (p.x - c.x) * Math.cos(c.heading) + (p.y - c.y) * Math.sin(c.heading) < 0;
      });
      if ((done ? away : shouldRelease(game, wait)) && release(game)) {
        run.releases.push(now);
        tell(now);
      }
    }
    const events = step(game, STEP);
    if (now >= start && events.length) tell(now + 1);
    if (events.some((e) => e.type === "lost")) return { run, game, news, steps: now + 1 };
  }
  throw new Error("the comet was never lost");
}
