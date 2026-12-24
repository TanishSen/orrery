// Pretend company for `npm run demo`. These players are made of code and really fly
// their games, but nobody is there, so every page is told that this is a demo.

import { EventEmitter } from "node:events";
import { createPilot } from "./pilot.js";

const NAMES = ["Caroline", "Tycho", "Halley", "Vera", "Aryabhata", "Hypatia", "Edwin", "Jocelyn"];

export function startDemo(live) {
  return NAMES.map((name, i) => {
    const server = new EventEmitter();
    const pilot = new EventEmitter();
    Object.assign(server, {
      readyState: 1,
      bufferedAmount: 0,
      send: (text) => queueMicrotask(() => pilot.emit("message", text)),
      close: () => server.emit("close"),
    });
    pilot.send = (text) => queueMicrotask(() => server.emit("message", text, false));
    live.accept(server, { address: `demo ${i}` });
    const { hello, stop } = createPilot(pilot, { name });
    const timer = setTimeout(hello, i * 1500);
    return () => {
      clearTimeout(timer);
      stop();
      server.close();
    };
  });
}
