// A player made of code. It joins, plays and sends messages just as a browser does,
// so the demo has company and the tests can fill the sky. `socket` needs `send` and
// `on("message")`.

import { STEP, aim, createGame, release, shouldRelease, step } from "../src/engine.js";
import { headingOf } from "../src/replay.js";

const TICK = 40; // milliseconds

// `goal` is the score after which it stops trying. `pause` is the wait between games.
export function createPilot(socket, { name, goal = () => 5 + Math.random() * 30, pause = 3000, games = Infinity, onOver = () => {}, onMessage = () => {} }) {
  const wide = true;
  let next;
  let timer;
  let left = games;
  const say = (message) => socket.send(JSON.stringify(message));

  function play() {
    const { id, seed } = next;
    const game = createGame({ seed, heading: headingOf(wide) });
    const limit = goal();
    const began = performance.now();
    const releases = [];
    let steps = 0;
    let told = 0;
    const tell = () => {
      say({ t: "fly", game: id, from: told, releases: releases.slice(told), step: steps });
      told = releases.length;
    };
    say({ t: "start", game: id, wide, start: -1 });
    timer = setInterval(() => {
      const due = ((performance.now() - began) / 1000) / STEP;
      while (steps < due) {
        const away = game.planets.slice(game.at + 1).every((p) => aim(game, p) === Infinity);
        if ((game.score >= limit ? away : shouldRelease(game)) && release(game)) {
          releases.push(steps);
          tell();
        }
        steps++;
        const events = step(game);
        if (events.length) tell();
        if (events.some((e) => e.type === "lost")) return clearInterval(timer);
      }
    }, TICK);
    timer.unref?.();
  }

  socket.on("message", (data) => {
    const message = JSON.parse(data);
    onMessage(message);
    if (message.t === "welcome") {
      next = message.game;
      if (!message.me) say({ t: "join", name });
      else play();
    } else if (message.t === "joined") play();
    else if (message.t === "ask") say({ t: "done", game: message.game });
    else if (message.t === "over" || message.t === "void") {
      next = message.next;
      if (message.t === "over") onOver(message);
      if (--left > 0) timer = setTimeout(play, pause * (0.5 + Math.random()));
      timer.unref?.();
    }
  });

  const beat = setInterval(() => say({ t: "beat", doing: "over", still: 0 }), 15000);
  beat.unref?.();
  return {
    hello: (token, game) => say({ t: "hello", token, game }),
    stop() {
      clearInterval(timer);
      clearTimeout(timer);
      clearInterval(beat);
    },
  };
}
